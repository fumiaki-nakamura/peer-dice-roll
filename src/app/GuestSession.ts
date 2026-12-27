import { type PeerJsOptions, PeerJsGuestTransport } from '../adapters/peerjs/PeerJsTransport'
import { InMemoryTrajectoryCache } from '../adapters/trajectory/InMemoryTrajectoryCache'
import { createGuestSession } from '../application/guest/createGuestSession'
import type { GuestRoomClient } from '../application/guest/GuestRoomClient'
import { RoomReplica } from '../application/guest/RoomReplica'
import type { Invitation } from '../application/invitation'
import { RollPlayback } from '../application/playback/RollPlayback'
import type { StagePlayer } from '../application/ports/Stage'
import type { GuestSessionStore, SavedGuestSession } from '../application/ports/Storage'
import type {
  TrajectoryArchive,
  TrajectoryCache,
  TrajectoryDecoder,
  TrajectoryHeaders,
} from '../application/ports/Trajectory'
import type { DeviceId } from '../domain/shared/DeviceId'
import type { FormatVersion } from '../domain/shared/FormatVersion'
import { ROLL_SETTLE_MS } from './rollTiming'

/**
 * ゲストとして動くための部品一式（07 の composition root の一部）。
 *
 * - ルームとの接続と軌跡の受信を組み立てる
 * - 複製が変わるたびに保存し、リロードしても続きから始める（04 の 1.2）
 * - ゲストをやめたら（退出・強制退室・ルームの終了・参加の拒否）、保存を消す
 */
export class GuestSession {
  readonly client: GuestRoomClient
  /** 受け取った軌跡（再生に使う）。 */
  readonly cache: TrajectoryCache
  /** ロールの演出の再生（ホストと同じ経路。I-2）。 */
  readonly playback: RollPlayback
  readonly invitation: Invitation
  /** 保存した複製から始めたか（リロードした端末。04 の 1.2）。 */
  readonly resumed: boolean
  private readonly stopSaving: () => void

  private constructor(parts: {
    client: GuestRoomClient
    cache: TrajectoryCache
    playback: RollPlayback
    invitation: Invitation
    resumed: boolean
    stopSaving: () => void
  }) {
    this.client = parts.client
    this.cache = parts.cache
    this.playback = parts.playback
    this.invitation = parts.invitation
    this.resumed = parts.resumed
    this.stopSaving = parts.stopSaving
  }

  /** 招待を使ってゲストになる。同じ招待の保存があれば、その複製から始める。 */
  static create(deps: {
    readonly invitation: Invitation
    readonly deviceId: DeviceId
    /** 主プレイヤーの名前（端末設定）。参加・再接続のたびに読む。 */
    readonly name: () => string
    readonly formatVersion: FormatVersion
    readonly headers: TrajectoryHeaders
    readonly decoder: TrajectoryDecoder
    readonly stage: StagePlayer
    readonly archive: TrajectoryArchive
    readonly store: GuestSessionStore
    readonly peerJs?: PeerJsOptions
    readonly diagnostic?: (message: string) => void
  }): GuestSession {
    const saved = deps.store.load()
    const resumed = saved !== null && sameInvitation(saved.invitation, deps.invitation)
    if (saved !== null && !resumed) {
      // 別のルームの保存は使わない
      deps.store.clear()
    }

    const cache = new InMemoryTrajectoryCache()
    const playback = new RollPlayback({
      cache,
      decoder: deps.decoder,
      stage: deps.stage,
      archive: deps.archive,
      // ゲストは DiceRolled を受け取ったらすぐに再生する（Q-39）
      startDelayMs: 0,
      settleMs: ROLL_SETTLE_MS,
      diagnostic: deps.diagnostic,
    })
    if (resumed) {
      // リロードしたゲストは、このゲームで再生済みの軌跡を見直せる
      void playback.restore()
    }
    const { client } = createGuestSession({
      transport: new PeerJsGuestTransport({
        hostId: deps.invitation.hostPeerId,
        inviteToken: deps.invitation.inviteToken,
        ...deps.peerJs,
      }),
      deviceId: deps.deviceId,
      name: deps.name,
      formatVersion: deps.formatVersion,
      cache,
      headers: deps.headers,
      replica: resumed ? new RoomReplica(saved) : undefined,
      onTrajectoryStored: (ref) => playback.trajectoryArrived(ref),
      diagnostic: deps.diagnostic,
    })
    // 届いたロールを再生する。状態全体で置き換えたとき（再接続など）は、取りこぼした演出を再生しない
    const stopPlaying = client.subscribe({ events: (messages) => playback.apply(messages) })

    const save = () => {
      const { room, history, hostSessionId, ready } = client.replica
      if (room === null || history === null || hostSessionId === null) {
        return
      }
      const session: SavedGuestSession = {
        invitation: deps.invitation,
        room,
        history,
        hostSessionId,
        ready,
      }
      deps.store.save(session)
    }
    const stopSaving = client.subscribe({
      snapshot: save,
      events: save,
      readiness: save,
      status: (status) => {
        if (status.kind === 'ended') {
          deps.store.clear()
        }
      },
      diagnostic: deps.diagnostic,
    })

    return new GuestSession({
      client,
      cache,
      playback,
      invitation: deps.invitation,
      resumed,
      stopSaving: () => {
        stopSaving()
        stopPlaying()
      },
    })
  }

  /** つないで参加する。つなげなければ投げる（「接続失敗」として再試行を選ばせる）。 */
  start(): Promise<void> {
    return this.client.start()
  }

  /** 保存を触らずに止める（次に開けば、保存から続きが始まる）。 */
  dispose(): void {
    this.stopSaving()
    this.playback.dispose()
    this.client.abandon()
  }
}

function sameInvitation(a: Invitation, b: Invitation): boolean {
  return a.hostPeerId === b.hostPeerId && a.inviteToken === b.inviteToken
}
