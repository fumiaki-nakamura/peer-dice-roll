import { type ConnectionQuality, qualityOfRtt, worstQuality } from '../connectionQuality'
import { type HistoryState, RollHistory } from '../../domain/history/RollHistory'
import type { OutcomeGenerator } from '../../domain/outcome/OutcomeGenerator'
import { OutcomeMethod } from '../../domain/outcome/OutcomeMethod'
import type { RollService } from '../../domain/roll/RollService'
import { applyRoomEvent } from '../../domain/room/applyRoomEvent'
import type { Room } from '../../domain/room/Room'
import type { RoomEvent, StampedRoomEvent } from '../../domain/room/RoomEvent'
import type { DiceSettings, HistoryVisibility, RoomState } from '../../domain/room/RoomState'
import { roomStateHash } from '../../domain/room/roomStateHash'
import type { DeviceId } from '../../domain/shared/DeviceId'
import { DomainError } from '../../domain/shared/DomainError'
import type { FormatVersion } from '../../domain/shared/FormatVersion'
import type { PlayerId } from '../../domain/shared/PlayerId'
import { PlayerName } from '../../domain/shared/PlayerName'
import type { RollId } from '../../domain/shared/RollId'
import type { TrajectoryPool } from '../../domain/trajectory/TrajectoryPool'
import type { ConnectionId, HostTransport } from '../ports/Transport'
import {
  type CatchUpReply,
  type CommandReply,
  type EventMessage,
  type GuestCommand,
  type HelloReply,
  type HelloRequest,
  type HistoryPayload,
  REJECT_CODES,
  type RejectCode,
  type Rejected,
  type Snapshot,
  type SyncHashes,
  type TrajectoryAck,
} from '../protocol/messages'

/** ホストの変化を知りたいもの（UI・自分の端末での再生など）。 */
export type HostListener = {
  /** 確定した変更。ゲストに配るのと同じもの。 */
  readonly events?: (messages: readonly EventMessage[]) => void
  /** 準備中かどうかが変わった（T-9）。 */
  readonly readiness?: (ready: boolean) => void
  /** ゲスト端末が参加・復帰し、メッセージを送れるようになった（後から接続した端末への軌跡の配信に使う）。 */
  readonly joined?: (deviceId: DeviceId) => void
  /** ゲストとの接続の品質が変わった（UC-22）。 */
  readonly quality?: (quality: ConnectionQuality | null) => void
}

/**
 * ホストのルームの進行（07 の `HostRoomService`）。ホスト端末だけで動く。
 *
 * - ゲストからの要求（参加・コマンド・取りこぼしの取り寄せ・全量の再読込）に応える
 * - 接続ごとに端末を覚え、切れたらオフラインにする（07 「メッセージの中の deviceId を信じて判定はしない」）
 * - ルームが返したイベントを履歴にも当てはめ、イベントごとに反映後のハッシュを付けて全員に配る
 * - 直近のイベントを覚えておき、取りこぼしの取り寄せに応える（07 の 1.1）
 * - 準備中かどうか（T-9）が変わったら全員に知らせる。軌跡の受信確認を受けて、配信状況を記録する
 * - ホスト自身の操作（管理者の操作と、ホストのプレイヤーの操作）の入り口になる
 *
 * ホスト自身の操作は、規則に反すれば `DomainError` を投げる。ゲストからのコマンドは、拒否理由のコードで応える。
 */
export class HostRoomService {
  /** 取りこぼしの取り寄せのために覚えておくイベントの数（07 の推奨値）。 */
  static readonly RECENT_EVENTS = 200

  private readonly room: Room
  private readonly generator: OutcomeGenerator
  private readonly pool: TrajectoryPool
  private readonly rollService: RollService
  private readonly transport: HostTransport
  private readonly formatVersion: FormatVersion
  private readonly clock: () => number
  private readonly generateRollId: () => RollId

  private history: HistoryState
  /** 最後に配った時点のルームの状態（イベントごとのハッシュを計算するために、ここから当てはめ直す）。 */
  private published: RoomState
  /** 参加済みの接続と、その端末。 */
  private readonly connections = new Map<ConnectionId, DeviceId>()
  /** 接続ごとの品質（ping の往復の時間から。UC-22）。 */
  private readonly qualities = new Map<ConnectionId, ConnectionQuality>()
  private lastQuality: ConnectionQuality | null = null
  private readonly recent: EventMessage[] = []
  private readonly listeners = new Set<HostListener>()
  private ready: boolean
  private closed = false

  constructor(params: {
    room: Room
    history: HistoryState
    generator: OutcomeGenerator
    pool: TrajectoryPool
    rollService: RollService
    transport: HostTransport
    formatVersion: FormatVersion
    /** いまの時刻（エポックからのミリ秒）。 */
    clock: () => number
    /** ロール ID（UUID v4）を作る関数。 */
    generateRollId: () => RollId
  }) {
    this.room = params.room
    this.history = params.history
    this.generator = params.generator
    this.pool = params.pool
    this.rollService = params.rollService
    this.transport = params.transport
    this.formatVersion = params.formatVersion
    this.clock = params.clock
    this.generateRollId = params.generateRollId
    this.published = params.room.state
    this.ready = this.computeReady()

    this.transport.listen({
      requests: {
        hello: (input, from) => this.handleHello(input, from),
        command: (input, from) => this.handleCommand(input, from),
        catchUp: (input) => this.handleCatchUp(input.sinceVersion),
        fullResync: () => this.snapshot({ full: true, state: this.history }),
      },
      messages: {
        trajectoryAck: (ack, from) => this.handleTrajectoryAck(ack, from),
      },
      disconnected: (connection) => this.handleDisconnected(connection),
      latency: (connection, rttMs) => {
        this.qualities.set(connection, qualityOfRtt(rttMs))
        this.refreshQuality()
      },
    })

    // 保存した状態から作り直したとき（ホストのリロード。06 の 4）は、まだどのゲストともつながっていない
    for (const device of this.room.state.devices) {
      if (device.deviceId !== this.hostDeviceId && device.presence === 'online') {
        this.publish(this.room.changePresence(device.deviceId, 'offline'))
      }
    }
  }

  get roomState(): RoomState {
    return this.room.state
  }

  get historyState(): HistoryState {
    return this.history
  }

  /** 振れるか（準備中でないか。T-9）。 */
  get isReady(): boolean {
    return this.ready
  }

  get hashes(): SyncHashes {
    return {
      stateHash: roomStateHash(this.room.state),
      historyHash: RollHistory.headHash(this.history),
    }
  }

  /** 変化を知らせる先を登録する。戻り値を呼ぶと登録を外す。 */
  subscribe(listener: HostListener): () => void {
    this.listeners.add(listener)

    return () => {
      this.listeners.delete(listener)
    }
  }

  /* ---------- ホスト自身の操作 ---------- */

  addPlayer(): void {
    this.publish(this.room.addPlayer(this.hostDeviceId))
  }

  removePlayer(playerId: PlayerId): void {
    this.publish(this.room.removePlayer(this.hostDeviceId, playerId))
  }

  /** 名前が不正なら `INVALID_NAME` で拒否する。 */
  rename(playerId: PlayerId, name: string): void {
    this.publish(this.room.rename(this.hostDeviceId, playerId, PlayerName.of(name)))
  }

  /** ホストのプレイヤーとして振る。`onBehalf` なら手番プレイヤーの代わりに振る（UC-16）。 */
  roll(playerId: PlayerId, options: { onBehalf?: boolean } = {}): void {
    this.rollAs(this.hostDeviceId, playerId, options.onBehalf === true)
  }

  endTurn(playerId: PlayerId): void {
    this.publish(this.room.endTurn(this.hostDeviceId, playerId))
  }

  startGame(): void {
    this.publish(this.room.startGame(this.hostDeviceId))
  }

  endGame(): void {
    this.publish(this.room.endGame(this.hostDeviceId))
  }

  skipTurn(): void {
    this.publish(this.room.skipTurn(this.hostDeviceId))
  }

  requestReroll(): void {
    this.publish(this.room.requestReroll(this.hostDeviceId))
  }

  grantExtraRoll(): void {
    this.publish(this.room.grantExtraRoll(this.hostDeviceId))
  }

  revertTurn(): void {
    this.publish(this.room.revertTurn(this.hostDeviceId))
  }

  reorder(playerIds: readonly PlayerId[]): void {
    this.publish(this.room.reorder(this.hostDeviceId, playerIds))
  }

  /** ダイス設定を変える。いまの出目方式で振れないダイス数なら `BAG_DICE_LIMIT` で拒否する（O-1, UC-13）。 */
  changeDiceSettings(diceSettings: DiceSettings): void {
    if (diceSettings.diceCount > OutcomeMethod.maxDiceCount(this.generator.method)) {
      throw new DomainError('BAG_DICE_LIMIT', 'いまの出目方式では、このダイス数で振れない')
    }
    this.publish(this.room.changeDiceSettings(this.hostDeviceId, diceSettings))
  }

  /**
   * 出目方式を変える（UC-14）。ゲーム中は変えられない（ソロは例外。R-25）。
   * いまのダイス数で振れない方式なら `BAG_DICE_LIMIT` で拒否する（O-1）。
   */
  changeOutcomeMethod(method: OutcomeMethod): void {
    if (this.room.state.diceSettings.diceCount > OutcomeMethod.maxDiceCount(method)) {
      throw new DomainError('BAG_DICE_LIMIT', 'この出目方式では、いまのダイス数で振れない')
    }
    // ルームが先に確かめる（ホストだけ・ゲーム中は変えられない）。全員には種類だけを知らせる（Q-15）
    const events = this.room.changeOutcomeMethod(this.hostDeviceId, method.kind)
    this.generator.reconfigure(method)
    this.publish(events)
  }

  changeHistoryVisibility(historyVisibility: HistoryVisibility): void {
    this.publish(this.room.changeHistoryVisibility(this.hostDeviceId, historyVisibility))
  }

  resetHistory(): void {
    this.publish(this.room.resetHistory(this.hostDeviceId))
  }

  /** 端末を外し、本人に通知してから接続を閉じる（UC-17）。 */
  kick(target: DeviceId): void {
    const events = this.room.kick(this.hostDeviceId, target)
    const targetConnections = this.connectionsOf(target)
    this.publish(events)
    for (const connection of targetConnections) {
      this.transport.send(connection, 'notice', { notice: 'kicked' })
      this.transport.disconnect(connection)
    }
  }

  /** 軌跡のバイナリを、その端末に送る（07 の `TrajectoryOffer`）。つながっていなければ送らない。 */
  sendTrajectory(deviceId: DeviceId, payload: ArrayBuffer): void {
    for (const connection of this.connectionsOf(deviceId)) {
      this.transport.send(connection, 'trajectory', payload)
    }
  }

  /** 定期的に呼ぶ（07 の ping は10秒ごと）。今の version とハッシュを全員に送る。 */
  sendHeartbeat(): void {
    const message = { version: this.room.state.version, hashes: this.hashes, ready: this.ready }
    for (const connection of this.connections.keys()) {
      this.transport.send(connection, 'heartbeat', message)
    }
  }

  /** 準備中かどうかを計算し直し、変わっていれば全員に知らせる（軌跡をプールに入れたときなどに呼ぶ）。 */
  refreshReadiness(): void {
    const ready = this.computeReady()
    if (ready === this.ready) {
      return
    }
    this.ready = ready
    for (const connection of this.connections.keys()) {
      this.transport.send(connection, 'readiness', { ready })
    }
    for (const listener of this.listeners) {
      listener.readiness?.(ready)
    }
  }

  /** ルームを閉じる（UC-25）。全員に通知して接続を閉じる。以後の要求には応えない。 */
  closeRoom(): void {
    for (const connection of this.connections.keys()) {
      this.transport.send(connection, 'notice', { notice: 'roomClosed' })
      this.transport.disconnect(connection)
    }
    this.connections.clear()
    this.closed = true
  }

  /** いまオンラインのゲスト端末（ホスト端末は含めない）。 */
  onlineGuests(): DeviceId[] {
    return this.room.state.devices
      .filter((device) => device.deviceId !== this.hostDeviceId && device.presence === 'online')
      .map((device) => device.deviceId)
  }

  /* ---------- ゲストからの要求 ---------- */

  private handleHello(input: HelloRequest, from: ConnectionId): HelloReply {
    if (this.closed) {
      return rejected('FORBIDDEN')
    }
    if (input.formatVersion !== this.formatVersion) {
      return rejected('FORMAT_MISMATCH')
    }

    let events: readonly StampedRoomEvent[]
    try {
      events = this.room.join(input.deviceId, PlayerName.of(input.name))
    } catch (error) {
      return rejected(toRejectCode(error))
    }

    // 同じ端末の古い接続（切断をまだ検知していないもの）は外す
    for (const connection of this.connectionsOf(input.deviceId)) {
      this.connections.delete(connection)
      this.transport.disconnect(connection)
    }

    // 軌跡の配信状況を、その端末が手元に持っている軌跡に合わせる（ホストのセッションが違えば何も持っていない）
    const cached = input.cachedTrajectories
    this.pool.syncDeliveries(
      input.deviceId,
      cached !== null && cached.hostSessionId === this.pool.hostSessionId
        ? cached.trajectoryIds
        : [],
    )

    // 参加したことは、本人には状態全体で伝えるので、イベントはほかの端末にだけ配る
    this.publish(events)
    this.refreshReadiness()
    this.connections.set(from, input.deviceId)
    const snapshot = this.snapshot(this.historyPayloadFor(input.historyCursor))
    for (const listener of this.listeners) {
      listener.joined?.(input.deviceId)
    }

    return { ok: true, snapshot }
  }

  private handleCommand(command: GuestCommand, from: ConnectionId): CommandReply {
    const deviceId = this.connections.get(from)
    if (this.closed || deviceId === undefined) {
      return rejected('NOT_JOINED')
    }

    try {
      switch (command.type) {
        case 'AddPlayer':
          this.publish(this.room.addPlayer(deviceId))
          break
        case 'RemovePlayer':
          this.publish(this.room.removePlayer(deviceId, command.playerId))
          break
        case 'Rename':
          this.publish(this.room.rename(deviceId, command.playerId, PlayerName.of(command.name)))
          break
        case 'RequestRoll':
          this.rollAs(deviceId, command.playerId, false)
          break
        case 'EndTurn':
          this.publish(this.room.endTurn(deviceId, command.playerId))
          break
        case 'Leave':
          this.publish(this.room.leave(deviceId))
          break
      }
    } catch (error) {
      return rejected(toRejectCode(error))
    }

    return { ok: true }
  }

  private handleCatchUp(sinceVersion: number): CatchUpReply {
    if (sinceVersion >= this.room.state.version) {
      return { full: false, events: [] }
    }
    const oldest = this.recent[0]
    if (oldest !== undefined && oldest.version <= sinceVersion + 1) {
      return {
        full: false,
        events: this.recent.filter((message) => message.version > sinceVersion),
      }
    }

    // 古すぎて残っていなければ全量
    return { full: true, snapshot: this.snapshot({ full: true, state: this.history }) }
  }

  private handleTrajectoryAck(ack: TrajectoryAck, from: ConnectionId): void {
    const deviceId = this.connections.get(from)
    if (deviceId === undefined || ack.hostSessionId !== this.pool.hostSessionId) {
      return
    }
    this.pool.markDelivered(ack.trajectoryId, deviceId)
    this.refreshReadiness()
  }

  /**
   * ゲストとの接続の品質（UC-22）。参加している接続のうち、いちばん悪いもの。
   * つないでいるゲストがいない・まだ測っていなければ `null`。
   */
  get linkQuality(): ConnectionQuality | null {
    return worstQuality(
      [...this.qualities]
        .filter(([connection]) => this.connections.has(connection))
        .map(([, quality]) => quality),
    )
  }

  private refreshQuality(): void {
    const quality = this.linkQuality
    if (quality === this.lastQuality) {
      return
    }
    this.lastQuality = quality
    for (const listener of this.listeners) {
      listener.quality?.(quality)
    }
  }

  private handleDisconnected(connection: ConnectionId): void {
    this.qualities.delete(connection)
    this.refreshQuality()
    const deviceId = this.connections.get(connection)
    if (deviceId === undefined) {
      return
    }
    this.connections.delete(connection)
    if (this.connectionsOf(deviceId).length > 0) {
      return
    }
    this.publish(this.room.changePresence(deviceId, 'offline'))
  }

  /* ---------- 内部 ---------- */

  private get hostDeviceId(): DeviceId {
    return this.room.state.hostDeviceId
  }

  private rollAs(actor: DeviceId, playerId: PlayerId, onBehalf: boolean): void {
    const result = this.rollService.roll({
      actor,
      playerId,
      onBehalf,
      onlineGuests: this.onlineGuests(),
      history: this.history,
      rollId: this.generateRollId(),
      now: this.clock(),
    })
    this.publish(result.events)
  }

  /**
   * ルームが返したイベントを、履歴に当てはめ、ハッシュを付けて全員に配る。
   * 1回の操作で複数のイベントが出たときも、イベントごとに当てはめた直後のハッシュを付ける（ゲストが1つずつ確かめるため）。
   */
  private publish(stamped: readonly StampedRoomEvent[]): void {
    if (stamped.length === 0) {
      return
    }

    let state = this.published
    const messages: EventMessage[] = []
    for (const { version, event } of stamped) {
      state = applyRoomEvent(state, event)
      if (RollHistory.isHistoryEvent(event)) {
        this.history = RollHistory.apply(this.history, event)
      }
      this.afterEvent(event)
      messages.push({
        version,
        event,
        hashes: {
          stateHash: roomStateHash(state),
          historyHash: RollHistory.headHash(this.history),
        },
      })
    }
    if (state.version !== this.room.state.version) {
      throw new Error('配るイベントとルームの状態がずれている')
    }
    this.published = state

    this.recent.push(...messages)
    this.recent.splice(0, Math.max(0, this.recent.length - HostRoomService.RECENT_EVENTS))
    for (const connection of this.connections.keys()) {
      for (const message of messages) {
        this.transport.send(connection, 'event', message)
      }
    }
    for (const listener of this.listeners) {
      listener.events?.(messages)
    }
    this.refreshReadiness()
  }

  /** イベントに合わせて、ルームの外の状態（軌跡プール・接続）を変える。 */
  private afterEvent(event: RoomEvent): void {
    switch (event.type) {
      case 'DiceSettingsChanged':
        this.pool.changeDiceCount(event.diceSettings.diceCount)
        break
      case 'DeviceLeft':
        this.pool.forgetDevice(event.deviceId)
        for (const connection of this.connectionsOf(event.deviceId)) {
          this.connections.delete(connection)
        }
        break
      default:
        break
    }
  }

  private connectionsOf(deviceId: DeviceId): ConnectionId[] {
    return [...this.connections]
      .filter(([, device]) => device === deviceId)
      .map(([connection]) => connection)
  }

  private computeReady(): boolean {
    return this.pool.isReady(this.room.state.diceSettings.diceCount, this.onlineGuests())
  }

  /** 再接続で手元の履歴がホストと一致していれば差分、そうでなければ全量（07 の 1.1）。 */
  private historyPayloadFor(cursor: HelloRequest['historyCursor']): HistoryPayload {
    if (cursor !== null) {
      const index = this.history.records.findIndex(
        (record) => record.sequenceNo === cursor.sequenceNo,
      )
      if (index >= 0 && this.history.records[index]!.chainHash === cursor.chainHash) {
        return {
          full: false,
          afterSequenceNo: cursor.sequenceNo,
          records: this.history.records.slice(index + 1),
        }
      }
    }

    return { full: true, state: this.history }
  }

  private snapshot(history: HistoryPayload): Snapshot {
    return {
      hostSessionId: this.pool.hostSessionId,
      room: this.room.state,
      history,
      hashes: this.hashes,
      ready: this.ready,
    }
  }
}

function rejected(reason: RejectCode): Rejected {
  return { ok: false, reason }
}

const rejectCodes: ReadonlySet<string> = new Set(REJECT_CODES)

/** ドメインの拒否を、ゲストに返す拒否理由のコードにする。ドメインの拒否でなければ不具合なので投げ直す。 */
function toRejectCode(error: unknown): RejectCode {
  if (!(error instanceof DomainError)) {
    throw error
  }

  return rejectCodes.has(error.code) ? (error.code as RejectCode) : 'FORBIDDEN'
}
