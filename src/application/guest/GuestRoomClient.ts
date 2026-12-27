import { type ConnectionQuality, qualityOfRtt } from '../connectionQuality'
import type { DeviceId } from '../../domain/shared/DeviceId'
import type { FormatVersion } from '../../domain/shared/FormatVersion'
import type { PlayerId } from '../../domain/shared/PlayerId'
import { type GuestLinkStatus, type GuestTransport, TransportError } from '../ports/Transport'
import type {
  CommandReply,
  EventMessage,
  GuestCommand,
  HeartbeatMessage,
  HelloRequest,
  NoticeMessage,
  RejectCode,
  Snapshot,
  TrajectoryAck,
} from '../protocol/messages'
import { RoomReplica } from './RoomReplica'

/**
 * ゲストとしての状態（04 の 1 の端末モードのうち、ゲストの部分）。
 * - `connecting`: つないで、参加を待っている
 * - `joined`: 参加済み
 * - `awaitingHost`: ホストとの接続が切れて、戻るのを待っている（「ホスト接続中...」のモーダル。04 の 1.1）
 * - `ended`: ゲストをやめた（ソロに戻る）。理由は退出・強制退室・ルームの終了・参加の拒否
 */
export type GuestStatus =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'joined' }
  | { readonly kind: 'awaitingHost' }
  | {
      readonly kind: 'ended'
      readonly reason: 'left' | 'kicked' | 'roomClosed' | 'rejected'
      /** 参加を拒否されたときの理由。 */
      readonly rejectCode: RejectCode | null
    }

/** ゲストの変化を知りたいもの（UI・再生など）。 */
export type GuestListener = {
  readonly status?: (status: GuestStatus) => void
  /** 当てはめたイベント（演出の再生などに使う）。取りこぼしの回復で当てはめたものも含む。 */
  readonly events?: (messages: readonly EventMessage[]) => void
  /** 状態全体で置き換えた（参加・再接続・全量の再読込）。取りこぼした演出は再生しない。 */
  readonly snapshot?: (replica: RoomReplica) => void
  readonly readiness?: (ready: boolean) => void
  /** 調査用の記録（全量を読み込み直しても一致しないなど。07 の 1.1）。 */
  readonly diagnostic?: (message: string) => void
  /** ホストとの接続の品質が変わった（UC-22）。 */
  readonly quality?: (quality: ConnectionQuality | null) => void
}

/**
 * ゲストのルームとの接続（07 の `GuestRoomClient`）。
 *
 * - つながるたびに `hello` を送って参加し（再接続を含む）、状態全体で複製を作る
 * - ホストのイベントを複製に当てはめる。取りこぼしなら差分を取り寄せ、食い違いなら全量を読み込み直す（07 の 1.1）
 * - 自分の操作をコマンドとして送る。楽観的に先に反映はしない（07 の 1）
 *
 * 状態は `RoomReplica` に持つ。保存とリロード（04 の 1.2）は、作るときに保存した複製を渡して行う。
 */
export class GuestRoomClient {
  private readonly transport: GuestTransport
  private readonly deviceId: DeviceId
  private readonly name: () => string
  private readonly formatVersion: FormatVersion
  private readonly cachedTrajectories: () => HelloRequest['cachedTrajectories']
  private readonly onTrajectory: (payload: ArrayBuffer) => void
  private readonly listeners = new Set<GuestListener>()
  readonly replica: RoomReplica

  private currentStatus: GuestStatus = { kind: 'connecting' }
  /** ホストとの接続の品質。つながってからまだ測っていなければ `null`、切れていれば 0。 */
  private quality: ConnectionQuality | null = null
  /** 状態全体や差分を取り寄せている間に届いたイベント。終わったら順に当てはめる。 */
  private readonly pending: EventMessage[] = []
  private syncing = false
  /** `hello` の応答を待っている間か。 */
  private helloInFlight = false
  /** `hello` の応答を待つ間に届いた、準備中かどうか（状態全体より新しいので、当てはめた後で使う）。 */
  private readyAfterHello: boolean | null = null
  /** 接続が閉じたときの理由（通知や拒否で先に分かっているもの）。 */
  private endReason: {
    reason: 'left' | 'kicked' | 'roomClosed' | 'rejected'
    code: RejectCode | null
  } | null = null

  constructor(params: {
    transport: GuestTransport
    deviceId: DeviceId
    /** 主プレイヤーの名前（端末設定）。参加・再接続のたびに読む。 */
    name: () => string
    formatVersion: FormatVersion
    /** リロードした端末なら、保存しておいた複製（04 の 1.2）。 */
    replica?: RoomReplica
    /** 手元の軌跡キャッシュにある軌跡（再接続のときに伝える。09）。 */
    cachedTrajectories?: () => HelloRequest['cachedTrajectories']
    /** 軌跡のバイナリが届いた（軌跡の受信の部品に渡す）。 */
    onTrajectory?: (payload: ArrayBuffer) => void
  }) {
    this.transport = params.transport
    this.deviceId = params.deviceId
    this.name = params.name
    this.formatVersion = params.formatVersion
    this.replica = params.replica ?? new RoomReplica()
    this.cachedTrajectories = params.cachedTrajectories ?? (() => null)
    this.onTrajectory = params.onTrajectory ?? (() => {})

    this.transport.listen({
      messages: {
        event: (message) => this.receiveEvent(message),
        trajectory: (payload) => this.onTrajectory(payload),
        readiness: ({ ready }) => this.updateReady(ready),
        heartbeat: (message) => this.receiveHeartbeat(message),
        notice: (message) => this.receiveNotice(message),
      },
      status: (status) => this.linkChanged(status),
      latency: (rttMs) => this.setQuality(qualityOfRtt(rttMs)),
    })
  }

  get status(): GuestStatus {
    return this.currentStatus
  }

  /** ホストとの接続の品質（UC-22）。まだ測っていなければ `null`、切れていれば 0。 */
  get linkQuality(): ConnectionQuality | null {
    return this.quality
  }

  subscribe(listener: GuestListener): () => void {
    this.listeners.add(listener)

    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * つなぐ。つながったら参加する。
   * 接続を断られたら（招待が無効・版が違うなど）、その理由でゲストをやめる。
   * つなげなかったときは `TransportError` を投げる（「接続失敗」として再試行を選ばせる。04 の 1）。
   */
  async start(): Promise<void> {
    try {
      await this.transport.connect()
    } catch (error) {
      if (error instanceof TransportError && error.code === 'rejected') {
        this.endReason = { reason: 'rejected', code: error.rejectCode }
        this.setStatus({ kind: 'ended', reason: 'rejected', rejectCode: error.rejectCode })
        return
      }
      throw error
    }
  }

  addPlayer(): Promise<CommandReply> {
    return this.command({ type: 'AddPlayer' })
  }

  removePlayer(playerId: PlayerId): Promise<CommandReply> {
    return this.command({ type: 'RemovePlayer', playerId })
  }

  rename(playerId: PlayerId, name: string): Promise<CommandReply> {
    return this.command({ type: 'Rename', playerId, name })
  }

  requestRoll(playerId: PlayerId): Promise<CommandReply> {
    return this.command({ type: 'RequestRoll', playerId })
  }

  endTurn(playerId: PlayerId): Promise<CommandReply> {
    return this.command({ type: 'EndTurn', playerId })
  }

  /** ルームから退出する（UC-12）。受け付けられたら接続を閉じてゲストをやめる。 */
  async leave(): Promise<CommandReply> {
    const reply = await this.command({ type: 'Leave' })
    if (reply.ok) {
      this.end('left', null)
    }

    return reply
  }

  /**
   * ホスト接続待ちのモーダルの「退出」（04 の 1.1）。ホストには何も送らず（送れない）、ゲストをやめる。
   * ゲーム中でもできる。強制退室されていなければ、同じ招待から入り直すと復帰できる。
   */
  abandon(): void {
    this.end('left', null)
  }

  /** 軌跡を受け取ったことをホストに伝える。 */
  acknowledgeTrajectory(ack: TrajectoryAck): void {
    this.transport.send('trajectoryAck', ack)
  }

  /* ---------- 内部 ---------- */

  private async command(command: GuestCommand): Promise<CommandReply> {
    return this.transport.request('command', command)
  }

  private setQuality(quality: ConnectionQuality | null): void {
    if (quality === this.quality) {
      return
    }
    this.quality = quality
    for (const listener of this.listeners) {
      listener.quality?.(quality)
    }
  }

  private linkChanged(status: GuestLinkStatus): void {
    switch (status) {
      case 'connected':
        // つながり直したら、次に測るまで品質は分からない
        this.setQuality(null)
        this.setStatus({ kind: 'connecting' })
        void this.hello()
        break
      case 'reconnecting':
        // つながり直したときの hello で状態全体を受け取り直すので、古い接続のイベントは捨てる
        this.pending.length = 0
        this.setQuality(0)
        this.setStatus({ kind: 'awaitingHost' })
        break
      case 'closed': {
        this.setQuality(0)
        const ended = this.endReason ?? { reason: 'roomClosed', code: null }
        this.setStatus({ kind: 'ended', reason: ended.reason, rejectCode: ended.code })
        break
      }
    }
  }

  private async hello(): Promise<void> {
    this.syncing = true
    this.helloInFlight = true
    this.readyAfterHello = null
    let reply
    try {
      reply = await this.transport.request('hello', {
        deviceId: this.deviceId,
        name: this.name(),
        formatVersion: this.formatVersion,
        lastVersion: this.replica.version,
        historyCursor: this.replica.historyCursor,
        cachedTrajectories: this.cachedTrajectories(),
      })
    } catch (error) {
      // 届かなかったら、次につながったときにやり直す
      this.syncing = false
      this.helloInFlight = false
      ignoreTransportError(error)
      return
    }

    if (!reply.ok) {
      this.syncing = false
      this.helloInFlight = false
      this.end('rejected', reply.reason)
      return
    }

    await this.replaceWith(reply.snapshot)
    // 応答を待つ間に届いた準備中かどうかは、状態全体より新しい（ホストは接続を覚えてから状態全体を作るため）
    this.helloInFlight = false
    if (this.readyAfterHello !== null) {
      this.updateReady(this.readyAfterHello)
    }
    this.setStatus({ kind: 'joined' })
    this.finishSync()
  }

  /** 状態全体で置き換える。一致しなければ、全量を1回だけ読み込み直す（それでも一致しなければ記録だけ残す）。 */
  private async replaceWith(snapshot: Snapshot): Promise<void> {
    let consistent = this.replica.applySnapshot(snapshot)
    if (!consistent) {
      const resynced = await this.requestFullResync()
      consistent = resynced !== null && this.replica.applySnapshot(resynced)
      if (!consistent) {
        this.diagnose('全量を読み込み直しても、ハッシュがホストと一致しない')
      }
    }
    for (const listener of this.listeners) {
      listener.snapshot?.(this.replica)
      listener.readiness?.(this.replica.ready)
    }
  }

  private receiveEvent(message: EventMessage): void {
    if (this.syncing) {
      this.pending.push(message)
      return
    }

    switch (this.replica.applyEvent(message)) {
      case 'applied':
        this.emitEvents([message])
        break
      case 'duplicate':
        break
      case 'gap':
        void this.catchUp()
        break
      case 'mismatch':
        this.emitEvents([message])
        this.diagnose(`version ${message.version} のハッシュが食い違った`)
        void this.fullResync()
        break
    }
  }

  private receiveHeartbeat(message: HeartbeatMessage): void {
    this.updateReady(message.ready)
    const version = this.replica.version
    if (this.syncing || version === null) {
      return
    }
    if (message.version > version) {
      void this.catchUp()
    } else if (message.version === version && !this.replica.matches(message.hashes)) {
      this.diagnose('ハートビートのハッシュが食い違った')
      void this.fullResync()
    }
  }

  private receiveNotice(message: NoticeMessage): void {
    // このあとホストが接続を閉じる
    this.endReason = { reason: message.notice, code: null }
  }

  /** 取りこぼしたイベントを取り寄せて当てはめる（07 の 1.1）。 */
  private async catchUp(): Promise<void> {
    const since = this.replica.version
    if (since === null) {
      return
    }
    this.syncing = true
    try {
      const reply = await this.transport.request('catchUp', { sinceVersion: since })
      if (reply.full) {
        await this.replaceWith(reply.snapshot)
      } else {
        const applied: EventMessage[] = []
        for (const message of reply.events) {
          const result = this.replica.applyEvent(message)
          if (result === 'applied') {
            applied.push(message)
          } else if (result !== 'duplicate') {
            this.emitEvents(applied)
            await this.resyncNow()
            return
          }
        }
        this.emitEvents(applied)
      }
    } catch (error) {
      ignoreTransportError(error)
    } finally {
      this.finishSync()
    }
  }

  /** 食い違いを見つけたので、全量を読み込み直す。 */
  private async fullResync(): Promise<void> {
    this.syncing = true
    try {
      await this.resyncNow()
    } catch (error) {
      ignoreTransportError(error)
    } finally {
      this.finishSync()
    }
  }

  private async resyncNow(): Promise<void> {
    const snapshot = await this.requestFullResync()
    if (snapshot !== null) {
      await this.replaceWith(snapshot)
    }
  }

  private async requestFullResync(): Promise<Snapshot | null> {
    const hashes = this.replica.hashes
    if (hashes === null) {
      return null
    }

    return this.transport.request('fullResync', { reason: 'HASH_MISMATCH', hashes })
  }

  /** 取り寄せの間にためたイベントを、順に当てはめる。 */
  private finishSync(): void {
    this.syncing = false
    while (this.pending.length > 0 && !this.syncing) {
      this.receiveEvent(this.pending.shift()!)
    }
  }

  private updateReady(ready: boolean): void {
    if (this.helloInFlight) {
      this.readyAfterHello = ready
      return
    }
    if (this.replica.ready === ready) {
      return
    }
    this.replica.setReady(ready)
    for (const listener of this.listeners) {
      listener.readiness?.(ready)
    }
  }

  private end(
    reason: 'left' | 'kicked' | 'roomClosed' | 'rejected',
    code: RejectCode | null,
  ): void {
    this.endReason = { reason, code }
    this.transport.close()
  }

  private setStatus(status: GuestStatus): void {
    if (this.currentStatus.kind === 'ended') {
      return
    }
    this.currentStatus = status
    for (const listener of this.listeners) {
      listener.status?.(status)
    }
  }

  private emitEvents(messages: readonly EventMessage[]): void {
    if (messages.length === 0) {
      return
    }
    for (const listener of this.listeners) {
      listener.events?.(messages)
    }
  }

  private diagnose(message: string): void {
    for (const listener of this.listeners) {
      listener.diagnostic?.(message)
    }
  }
}

/** 通信の失敗は、つながり直したときの `hello` でやり直すので捨てる。それ以外（不具合）は投げ直す。 */
function ignoreTransportError(error: unknown): void {
  if (!(error instanceof TransportError)) {
    throw error
  }
}
