import type { PeerJsOptions } from '../adapters/peerjs/PeerJsTransport'
import {
  type KeyValueStorage,
  LocalStorageGuestSession,
  LocalStoragePreferences,
  LocalStorageRoomStore,
  LocalStorageSoloStore,
} from '../adapters/storage/LocalStorageStores'
import { Invitation } from '../application/invitation'
import type { WakeLock } from '../application/ports/Platform'
import type {
  GuestSessionStore,
  PreferencesStore,
  RoomStore,
  SoloStore,
} from '../application/ports/Storage'
import type { StagePlayer } from '../application/ports/Stage'
import { TransportError } from '../application/ports/Transport'
import type {
  PhysicsSimulator,
  TrajectoryArchive,
  TrajectoryDecoder,
  TrajectoryHeaders,
} from '../application/ports/Trajectory'
import { DeviceId } from '../domain/shared/DeviceId'
import type { FormatVersion } from '../domain/shared/FormatVersion'
import { PlayerName } from '../domain/shared/PlayerName'
import type { AppConfig } from './config'
import { GuestSession } from './GuestSession'
import { HostSession } from './HostSession'
import type { Randomness } from './randomness'

/** 端末のモード（04 の 1）。 */
export type AppMode =
  | { readonly kind: 'solo'; readonly session: HostSession }
  | { readonly kind: 'host'; readonly session: HostSession }
  | { readonly kind: 'guest'; readonly session: GuestSession }

/**
 * 起動したときに何から始めるか（04 の 1）。
 * 1. URL に招待があれば、そのルームに参加する。名前をまだ入れていなければ、名前を入れてもらってから参加する（`askName`。UC-01）
 * 2. ゲストとしての保存があれば、ゲストとして続ける（ホスト接続待ちから始まる。04 の 1.2）
 * 3. ホストとしての保存があれば、ルームを開き直す（ホストのリロード。06 の 4）
 * 4. どれもなければ、ソロ
 */
export type StartPlan =
  | { readonly kind: 'join'; readonly invitation: Invitation }
  | { readonly kind: 'askName'; readonly invitation: Invitation }
  | { readonly kind: 'resumeGuest'; readonly invitation: Invitation }
  | { readonly kind: 'resumeHost' }
  | { readonly kind: 'solo' }

export function planStart(params: {
  readonly url: string
  readonly guestStore: GuestSessionStore
  readonly roomStore: RoomStore
  /** 主プレイヤーの名前を入れてあるか（参加には名前が要る。UC-01）。 */
  readonly hasName: boolean
}): StartPlan {
  const fromUrl = Invitation.fromUrl(params.url)
  if (fromUrl !== null) {
    return params.hasName
      ? { kind: 'join', invitation: fromUrl }
      : { kind: 'askName', invitation: fromUrl }
  }
  const guest = params.guestStore.load()
  if (guest !== null) {
    return { kind: 'resumeGuest', invitation: guest.invitation }
  }
  if (params.roomStore.load() !== null) {
    return { kind: 'resumeHost' }
  }

  return { kind: 'solo' }
}

/** アプリの組み立てに要るもの（ブラウザ固有のものは、ここから渡す）。 */
export type AppDeps = {
  readonly config: AppConfig
  readonly storage: KeyValueStorage
  readonly randomness: Randomness
  readonly clock: () => number
  readonly simulator: PhysicsSimulator
  readonly headers: TrajectoryHeaders
  readonly decoder: TrajectoryDecoder
  /** 演出の再生（端末に1つ。ソロ・ホスト・ゲストで共通）。 */
  readonly stage: StagePlayer
  /** 再生済みの軌跡の保存庫（端末に1つ）。 */
  readonly archive: TrajectoryArchive
  readonly formatVersion: FormatVersion
  /** 名前を入れていないときに、ソロで使う名前（表示の言語の文言）。 */
  readonly defaultName: string
  readonly peerJs?: PeerJsOptions
  /** 画面のスリープ抑止。ホストかゲストの間だけ止める（04 の 1、Q-29）。 */
  readonly wakeLock?: WakeLock
  /**
   * 端末間の通信ができるか（`RTCPeerConnection` があるか。07 の 4.4）。既定は `true`。
   * できなければ、招待や保存があってもソロのまま始め、ルームを開く・参加するは断る。
   */
  readonly canConnect?: boolean
  readonly diagnostic?: (message: string) => void
}

/**
 * アプリ全体の組み立てと、端末のモードの切り替え（07 の composition root）。
 * 画面（Vue）はこれを通して、ソロ・ホスト・ゲストの部品を使う。
 */
export class AppContext {
  readonly preferences: PreferencesStore
  private readonly deps: AppDeps
  private readonly roomStore: RoomStore
  private readonly guestStore: GuestSessionStore
  private readonly soloStore: SoloStore
  private currentMode: AppMode
  private readonly listeners = new Set<(mode: AppMode) => void>()

  constructor(deps: AppDeps) {
    this.deps = deps
    const storeParams = {
      storage: deps.storage,
      prefix: deps.config.storagePrefix,
      diagnostic: deps.diagnostic,
    }
    this.preferences = new LocalStoragePreferences({
      ...storeParams,
      generateDeviceId: () => DeviceId.of(deps.randomness.uuid()),
    })
    this.roomStore = new LocalStorageRoomStore(storeParams)
    this.guestStore = new LocalStorageGuestSession(storeParams)
    this.soloStore = new LocalStorageSoloStore(storeParams)
    this.currentMode = { kind: 'solo', session: this.createSolo() }
  }

  get mode(): AppMode {
    return this.currentMode
  }

  /** 端末間の通信ができるか（07 の 4.4）。できなければ、画面はルームを開く・参加するを出さない。 */
  get canConnect(): boolean {
    return this.deps.canConnect ?? true
  }

  /** モードが変わったら知らせる。戻り値を呼ぶとやめる。 */
  subscribe(listener: (mode: AppMode) => void): () => void {
    this.listeners.add(listener)

    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * 起動したときの処理。URL の招待・保存に従って、参加・ゲストの続き・ホストの続きを始める。
   * つなげなかったときは投げる（ソロのまま、「接続失敗」を表示する）。
   *
   * ソロのまま終わったときだけ、ソロとして動き始める（保存・軌跡の準備）。招待リンクから開いてゲストになる端末では、
   * 物理シミュレーション（cannon-es）を読み込まない（07 の「依存の向き」）。
   *
   * 招待があっても名前をまだ入れていなければ（`askName`）、参加もソロも始めずに返す。画面は名前を聞き、
   * 入れてもらったら `joinRoom` で参加する。参加をやめたら `startSolo` でソロを始める。
   */
  async start(url: string): Promise<StartPlan> {
    // 通信ができないブラウザでは、招待や保存があってもソロのまま（画面に「対戦できません」と出す）
    const plan: StartPlan = this.canConnect
      ? planStart({
          url,
          guestStore: this.guestStore,
          roomStore: this.roomStore,
          hasName: isUsableName(this.preferences.load().playerName),
        })
      : { kind: 'solo' }
    if (plan.kind === 'askName') {
      return plan
    }
    try {
      switch (plan.kind) {
        case 'join':
        case 'resumeGuest':
          await this.joinRoom(plan.invitation)
          break
        case 'resumeHost':
          await this.openRoom()
          break
        case 'solo':
          break
      }
    } finally {
      if (this.currentMode.kind === 'solo') {
        this.currentMode.session.startSolo()
      }
    }

    return plan
  }

  /**
   * ルームを開いてホストになる（UC-03）。主プレイヤーの名前が必要（UC-01。なければ `INVALID_NAME`）。
   * シグナリングサーバに登録できなければ投げ、ソロのままにする。
   */
  async openRoom(onError?: (code: string) => void): Promise<HostSession> {
    this.requireConnectable()
    const hostName = PlayerName.of(this.preferences.load().playerName)
    const session = await HostSession.open({
      ...this.hostDeps(),
      hostName,
      store: this.roomStore,
      peerJs: this.deps.peerJs,
      onError,
    })
    this.switchTo({ kind: 'host', session })

    return session
  }

  /**
   * 招待を使ってゲストになる（UC-05）。主プレイヤーの名前が必要（UC-01）。
   * つなげなければ投げ、ソロのままにする。
   */
  async joinRoom(invitation: Invitation): Promise<GuestSession> {
    this.requireConnectable()
    const preferences = this.preferences.load()
    PlayerName.of(preferences.playerName)
    const session = GuestSession.create({
      invitation,
      deviceId: preferences.deviceId,
      name: () => this.preferences.load().playerName,
      formatVersion: this.deps.formatVersion,
      headers: this.deps.headers,
      decoder: this.deps.decoder,
      stage: this.deps.stage,
      archive: this.deps.archive,
      store: this.guestStore,
      peerJs: this.deps.peerJs,
      diagnostic: this.deps.diagnostic,
    })
    await session.start()
    this.switchTo({ kind: 'guest', session })

    return session
  }

  /**
   * ソロのまま使う（招待を開いたが、名前を聞いている途中で参加をやめた・参加できなかった）。
   * ソロのときだけ、ソロとして動き始める（保存・軌跡の準備）。何度呼んでもよい。
   */
  startSolo(): void {
    if (this.currentMode.kind === 'solo') {
      this.currentMode.session.startSolo()
    }
  }

  /** ソロに戻る（ルームを閉じた・ゲストをやめた後）。ホストならルームを閉じる。ソロの保存があれば、その続きから。 */
  returnToSolo(): void {
    if (this.currentMode.kind === 'host') {
      this.currentMode.session.close()
    }
    if (
      this.currentMode.kind === 'guest' &&
      this.currentMode.session.client.status.kind !== 'ended'
    ) {
      this.currentMode.session.client.abandon()
    }
    const solo = this.createSolo()
    solo.startSolo()
    this.switchTo({ kind: 'solo', session: solo })
  }

  private switchTo(mode: AppMode): void {
    if (this.currentMode.kind === 'solo' && mode.kind !== 'solo') {
      // ソロの保存は残す（ルームを閉じた後に、続きに戻れるように）
      this.currentMode.session.dispose()
    }
    if (this.currentMode.kind === 'guest') {
      // ゲストをやめた端末の演出は止める（ホストとソロは、閉じるときに止まる）
      this.currentMode.session.playback.dispose()
    }
    this.currentMode = mode
    // ソロには、利用者から見たルームへの参加やゲームの開始・終了の操作がないので、スリープしてよい
    this.deps.wakeLock?.setActive(mode.kind !== 'solo')
    for (const listener of this.listeners) {
      listener(mode)
    }
  }

  private requireConnectable(): void {
    if (!this.canConnect) {
      throw new TransportError('not-connected', 'このブラウザには、端末間の通信の機能がない')
    }
  }

  private createSolo(): HostSession {
    return HostSession.solo({ ...this.hostDeps(), store: this.soloStore })
  }

  private hostDeps() {
    const preferences = this.preferences.load()

    return {
      config: this.deps.config,
      deviceId: preferences.deviceId,
      hostName: nameOrDefault(preferences.playerName, this.deps.defaultName),
      randomness: this.deps.randomness,
      clock: this.deps.clock,
      simulator: this.deps.simulator,
      headers: this.deps.headers,
      decoder: this.deps.decoder,
      stage: this.deps.stage,
      archive: this.deps.archive,
      formatVersion: this.deps.formatVersion,
      diagnostic: this.deps.diagnostic,
    }
  }
}

/** 入れた名前が、プレイヤー名として使えるか（ルームを開く・参加するのに要る。UC-01）。 */
function isUsableName(name: string): boolean {
  try {
    PlayerName.of(name)
    return true
  } catch {
    return false
  }
}

/** 入れた名前が使えなければ、既定の名前にする。 */
function nameOrDefault(name: string, fallback: string): PlayerName {
  try {
    return PlayerName.of(name)
  } catch {
    return PlayerName.of(fallback)
  }
}
