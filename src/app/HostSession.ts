import { LocalNetwork } from '../adapters/local/LocalTransport'
import { type PeerJsOptions, PeerJsHostTransport } from '../adapters/peerjs/PeerJsTransport'
import { InMemoryTrajectoryCache } from '../adapters/trajectory/InMemoryTrajectoryCache'
import { HostRoomService } from '../application/host/HostRoomService'
import { HostTrajectorySupplyService } from '../application/host/HostTrajectorySupplyService'
import { Invitation } from '../application/invitation'
import { RollPlayback } from '../application/playback/RollPlayback'
import type { StagePlayer } from '../application/ports/Stage'
import type { RoomStore, SavedSolo, SoloStore } from '../application/ports/Storage'
import type {
  PhysicsSimulator,
  TrajectoryArchive,
  TrajectoryCache,
  TrajectoryDecoder,
  TrajectoryHeaders,
} from '../application/ports/Trajectory'
import type { HostTransport } from '../application/ports/Transport'
import { RollHistory } from '../domain/history/RollHistory'
import { OutcomeGenerator } from '../domain/outcome/OutcomeGenerator'
import { type OutcomeMethod, UniformMethod } from '../domain/outcome/OutcomeMethod'
import { mathRandomSource } from '../domain/outcome/RandomSource'
import { RollService } from '../domain/roll/RollService'
import { Room } from '../domain/room/Room'
import type { DeviceId } from '../domain/shared/DeviceId'
import type { FormatVersion } from '../domain/shared/FormatVersion'
import { HostSessionId } from '../domain/shared/HostSessionId'
import { PlayerId } from '../domain/shared/PlayerId'
import type { PlayerName } from '../domain/shared/PlayerName'
import { RollId } from '../domain/shared/RollId'
import { RoomId } from '../domain/shared/RoomId'
import { TrajectoryPool } from '../domain/trajectory/TrajectoryPool'
import type { AppConfig } from './config'
import type { Randomness } from './randomness'
import { ROLL_SETTLE_MS } from './rollTiming'

/** ハートビートの間隔（07 の通信の前提: ping は10秒ごと）。 */
const HEARTBEAT_INTERVAL_MS = 10_000

/** ホスト（とソロ）の組み立てに要るもの。 */
export type HostSessionDeps = {
  readonly config: AppConfig
  readonly deviceId: DeviceId
  /** ホストの主プレイヤーの名前。 */
  readonly hostName: PlayerName
  readonly randomness: Randomness
  readonly clock: () => number
  readonly simulator: PhysicsSimulator
  readonly headers: TrajectoryHeaders
  readonly decoder: TrajectoryDecoder
  readonly stage: StagePlayer
  readonly archive: TrajectoryArchive
  readonly formatVersion: FormatVersion
  readonly diagnostic?: (message: string) => void
}

/** 状態の保存先。ホストは招待と一緒にルームの保存へ、ソロはソロの保存へ書く。 */
type StateSink = {
  save(state: SavedSolo): void
  /** ルームを閉じたときに消す（ソロは消さない）。 */
  clear?(): void
}

/**
 * ホスト（またはソロ）として動くための部品一式（07 の composition root の一部）。
 *
 * - ルーム・履歴・出目生成器・軌跡プール・RollService・HostRoomService・軌跡の準備と配信を組み立てる
 * - 状態が変わるたびに保存し、リロード後は保存から続ける（ホストは 06 の 4、ソロは 2026-11-07 の決定）
 * - ホストは、10秒ごとにハートビートを送る
 *
 * ソロは、通信相手のいない端末内の通信で、同じ部品を動かす（方針3）。
 */
export class HostSession {
  readonly service: HostRoomService
  /** 自分の軌跡キャッシュ（再生に使う。I-2）。 */
  readonly cache: TrajectoryCache
  /** ロールの演出の再生（ゲストと同じ経路。I-2）。 */
  readonly playback: RollPlayback
  /** ソロなら `null`。 */
  readonly invitation: Invitation | null

  private readonly supply: HostTrajectorySupplyService
  private readonly generator: OutcomeGenerator
  private readonly transport: HostTransport & { destroy?: () => void }
  private readonly sink: StateSink
  /** 保存から続けているか（ソロを始めたときに、再生済みの軌跡を消すかを決める）。 */
  private readonly restored: boolean
  private readonly solo: boolean
  private readonly publicUrl: string
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private soloStarted = false

  private constructor(parts: {
    service: HostRoomService
    cache: TrajectoryCache
    playback: RollPlayback
    supply: HostTrajectorySupplyService
    generator: OutcomeGenerator
    transport: HostTransport & { destroy?: () => void }
    invitation: Invitation | null
    sink: StateSink
    restored: boolean
    solo: boolean
    publicUrl: string
  }) {
    this.service = parts.service
    this.cache = parts.cache
    this.playback = parts.playback
    this.supply = parts.supply
    this.generator = parts.generator
    this.transport = parts.transport
    this.invitation = parts.invitation
    this.sink = parts.sink
    this.restored = parts.restored
    this.solo = parts.solo
    this.publicUrl = parts.publicUrl
  }

  /**
   * ソロを組み立てる（開いた時点でゲーム中。R-24）。保存があれば、その続きから。
   * `startSolo()` を呼ぶまでは、保存も、再生済みの軌跡の消去も、軌跡の準備（物理シミュレーション）もしない。
   * 起動時はソロとして組み立ててから、招待や保存に従ってゲスト・ホストに移ることがあるため。
   */
  static solo(deps: HostSessionDeps & { readonly store: SoloStore }): HostSession {
    const saved = usableSolo(deps.store.load(), deps.deviceId)

    return HostSession.assemble(deps, {
      room: saved,
      solo: true,
      transport: new LocalNetwork().createHost(),
      invitation: null,
      sink: { save: (state) => deps.store.save(state) },
    })
  }

  /**
   * ソロとして動き始める（起動してソロのままと決まったとき・ソロに戻ったとき）。2回呼んでもよい。
   *
   * - 保存から続けるのでなければ、新しいゲームの開始なので、再生済みの軌跡を消す（09 の6）
   * - 軌跡の準備を始める。招待リンクから起動してゲストになる端末では呼ばないので、
   *   シミュレーション（cannon-es）を読み込まず、ゲストとして保存した軌跡も消さない（07）
   */
  startSolo(): void {
    if (!this.soloStarted) {
      this.soloStarted = true
      if (!this.restored) {
        this.playback.clearArchive()
      }
      this.persist()
    }
    this.supply.start()
  }

  /**
   * ルームを開く。保存があれば、その続きから開く（ホストのリロード）。
   * シグナリングサーバに登録できなければ投げる（「接続失敗」として再試行を選ばせる。04 の 1）。
   */
  static async open(
    deps: HostSessionDeps & {
      readonly store: RoomStore
      readonly peerJs?: PeerJsOptions
      /** 致命的なエラー（ID が使用中など）を知らせる先。 */
      readonly onError?: (message: string) => void
    },
  ): Promise<HostSession> {
    const saved = usableRoom(deps.store.load(), deps.deviceId)
    const invitation = saved?.invitation ?? {
      hostPeerId: `${deps.config.storagePrefix}-${deps.randomness.uuid()}`,
      inviteToken: deps.randomness.token(),
    }
    const transport = new PeerJsHostTransport({
      id: invitation.hostPeerId,
      inviteToken: invitation.inviteToken,
      ...deps.peerJs,
      onError: (error, fatal) => {
        deps.diagnostic?.(`ホストの通信のエラー（${error.code}）: ${error.message}`)
        if (fatal) {
          deps.onError?.(error.code)
        }
      },
    })
    const session = HostSession.assemble(deps, {
      room: saved,
      solo: false,
      transport,
      invitation,
      sink: {
        save: (state) => deps.store.save({ ...state, invitation }),
        clear: () => deps.store.clear(),
      },
    })

    try {
      await transport.open()
    } catch (error) {
      session.stop()
      throw error
    }
    session.supply.start()
    session.heartbeat = setInterval(() => session.service.sendHeartbeat(), HEARTBEAT_INTERVAL_MS)

    return session
  }

  private static assemble(
    deps: HostSessionDeps,
    options: {
      room: SavedSolo | null
      solo: boolean
      transport: HostTransport & { destroy?: () => void }
      invitation: Invitation | null
      sink: StateSink
    },
  ): HostSession {
    const { randomness } = deps
    const generatePlayerId = () => PlayerId.of(randomness.uuid())
    const saved = options.room
    const room =
      saved === null
        ? Room.open({
            roomId: RoomId.of(randomness.uuid()),
            hostDeviceId: deps.deviceId,
            hostName: deps.hostName,
            solo: options.solo,
            generatePlayerId,
          })
        : Room.restore(saved.room, generatePlayerId)
    const generator =
      saved === null
        ? new OutcomeGenerator(UniformMethod.create(), mathRandomSource)
        : OutcomeGenerator.restore(saved.outcome, mathRandomSource)
    // 軌跡プールは保存しないので、ホストのセッションごとに作り直す（Q-36）
    const pool = new TrajectoryPool({
      hostSessionId: HostSessionId.of(randomness.uint32()),
      formatVersion: deps.formatVersion,
      diceCount: room.state.diceSettings.diceCount,
      capacity: deps.config.trajectoryPoolSize,
    })
    const service = new HostRoomService({
      room,
      history: saved?.history ?? RollHistory.empty(room.state.roomId),
      generator,
      pool,
      rollService: new RollService({
        room,
        generator,
        pool,
        timing: { startDelayMs: deps.config.rollStartDelayMs, settleMs: ROLL_SETTLE_MS },
      }),
      transport: options.transport,
      formatVersion: deps.formatVersion,
      clock: deps.clock,
      generateRollId: () => RollId.of(randomness.uuid()),
    })
    const cache = new InMemoryTrajectoryCache()
    const playback = new RollPlayback({
      cache,
      decoder: deps.decoder,
      stage: deps.stage,
      archive: deps.archive,
      // ゲストに届くまでの片道の遅延の分だけ遅らせる。ソロは配る相手がいないので待たない（Q-39）
      startDelayMs: options.solo ? 0 : deps.config.rollStartDelayMs,
      settleMs: ROLL_SETTLE_MS,
      diagnostic: deps.diagnostic,
    })
    if (saved !== null) {
      // 保存から続けるなら、このゲームで再生済みの軌跡を見直せる
      void playback.restore()
    }
    const supply = new HostTrajectorySupplyService({
      host: service,
      pool,
      simulator: deps.simulator,
      headers: deps.headers,
      cache,
      random: mathRandomSource,
      diagnostic: deps.diagnostic,
    })

    const session = new HostSession({
      service,
      cache,
      playback,
      supply,
      generator,
      transport: options.transport,
      invitation: options.invitation,
      sink: options.sink,
      restored: saved !== null,
      solo: options.solo,
      publicUrl: deps.config.publicUrl,
    })
    // ソロは、動き始めるまで保存しない（起動してすぐホスト・ゲストに移ったときに、空のソロを残さない）
    if (!options.solo) {
      session.persist()
    }
    service.subscribe({
      events: (messages) => {
        session.persist()
        playback.apply(messages)
      },
    })

    return session
  }

  /** 招待リンク（ソロなら `null`）。公開 URL（`VITE_PUBLIC_URL`）から組み立てる（M-2）。 */
  inviteUrl(): string | null {
    return this.invitation === null ? null : Invitation.toUrl(this.publicUrl, this.invitation)
  }

  /** 出目方式を変える（UC-14）。ルームのイベントにはならないので、ここで保存する。 */
  changeOutcomeMethod(method: OutcomeMethod): void {
    this.service.changeOutcomeMethod(method)
    this.persist()
  }

  get outcomeMethod(): OutcomeMethod {
    return this.generator.method
  }

  /** ルームを閉じる（UC-25）。ゲストに知らせ、保存を消す。ソロの保存は消さない。 */
  close(): void {
    this.service.closeRoom()
    this.dispose()
    this.sink.clear?.()
  }

  /**
   * 部品（タイマー・軌跡の準備・通信）を止める。保存は消さないので、次に開けば続きから始まる。
   * 通信はライブラリの作法で閉じるので、つながっているゲストにはルームの終了に見える。
   */
  dispose(): void {
    this.stop()
  }

  private stop(): void {
    this.supply.stop()
    this.playback.dispose()
    if (this.heartbeat !== null) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
    }
    this.transport.destroy?.()
  }

  private persist(): void {
    if (this.solo && !this.soloStarted) {
      return
    }
    this.sink.save({
      room: this.service.roomState,
      history: this.service.historyState,
      outcome: this.generator.snapshot(),
    })
  }
}

/** 保存したルームが、この端末のものとして使えるか（別の端末 ID のホストの保存は使わない）。 */
function usableRoom<T extends SavedSolo>(saved: T | null, deviceId: DeviceId): T | null {
  return saved !== null && saved.room.hostDeviceId === deviceId && !saved.room.solo ? saved : null
}

/** 保存したソロが、この端末のものとして使えるか。 */
function usableSolo(saved: SavedSolo | null, deviceId: DeviceId): SavedSolo | null {
  return saved !== null && saved.room.hostDeviceId === deviceId && saved.room.solo ? saved : null
}
