import { type HistoryState, RollHistory } from '../../domain/history/RollHistory'
import { applyRoomEvent } from '../../domain/room/applyRoomEvent'
import type { RoomState } from '../../domain/room/RoomState'
import { roomStateHash } from '../../domain/room/roomStateHash'
import type { HostSessionId } from '../../domain/shared/HostSessionId'
import type { StateHash } from '../../domain/shared/StateHash'
import type { EventMessage, Snapshot, SyncHashes } from '../protocol/messages'

/**
 * イベントを当てはめた結果。
 * - `applied`: 当てはめた
 * - `duplicate`: もう当てはめてある（手元の version 以下）。何もしない
 * - `gap`: 取りこぼしがある（手元 + 1 より先）。当てはめていない。差分を取り寄せる
 * - `mismatch`: 当てはめたが、ハッシュがホストと食い違った。全量を読み込み直す
 */
export type ApplyResult = 'applied' | 'duplicate' | 'gap' | 'mismatch'

/**
 * ゲストが持つ、ルームと履歴の読み取り用の複製（07 の `RoomReplica`）。
 *
 * ホストから受け取った状態全体とイベントを当てはめるだけで、規則の判定はしない（UI のボタンの有効・無効の参考には使う）。
 * 当てはめた後のハッシュをホストのものと比べ、取りこぼしと食い違いを見つける（07 の 1.1）。
 * 状態は素のデータなので、そのまま保存してリロード後に作り直せる（04 の 1.2）。
 */
export class RoomReplica {
  private roomState: RoomState | null
  private historyState: HistoryState | null
  private session: HostSessionId | null
  private isReady: boolean

  constructor(
    saved: {
      room: RoomState
      history: HistoryState
      hostSessionId: HostSessionId
      ready: boolean
    } | null = null,
  ) {
    this.roomState = saved?.room ?? null
    this.historyState = saved?.history ?? null
    this.session = saved?.hostSessionId ?? null
    this.isReady = saved?.ready ?? false
  }

  get room(): RoomState | null {
    return this.roomState
  }

  get history(): HistoryState | null {
    return this.historyState
  }

  /** ホストのセッション。変わったら、軌跡キャッシュの古い軌跡は使えない（09 の参加者が変わったとき）。 */
  get hostSessionId(): HostSessionId | null {
    return this.session
  }

  /** 振れるか（準備中でないか。T-9）。 */
  get ready(): boolean {
    return this.isReady
  }

  /** 手元の version。まだ何も受け取っていなければ `null`。 */
  get version(): number | null {
    return this.roomState?.version ?? null
  }

  /** 手元で計算したハッシュ。まだ何も受け取っていなければ `null`。 */
  get hashes(): SyncHashes | null {
    if (this.roomState === null || this.historyState === null) {
      return null
    }

    return {
      stateHash: roomStateHash(this.roomState),
      historyHash: RollHistory.headHash(this.historyState),
    }
  }

  /** 再接続のときにホストに伝える、手元の履歴の最新の記録。記録がなければ `null`。 */
  get historyCursor(): { sequenceNo: number; chainHash: StateHash } | null {
    const last = this.historyState?.records.at(-1)

    return last === undefined ? null : { sequenceNo: last.sequenceNo, chainHash: last.chainHash }
  }

  /**
   * 状態全体で置き換える。履歴が差分なら、手元の履歴に足す。
   * 当てはめた結果のハッシュがホストのものと一致すれば `true`。一致しなければ（手元が置き換わっていても）`false`。
   */
  applySnapshot(snapshot: Snapshot): boolean {
    let history: HistoryState
    if (snapshot.history.full) {
      history = snapshot.history.state
      if (!RollHistory.isConsistent(history)) {
        return false
      }
    } else {
      const base = this.historyState
      const last = base?.records.at(-1)?.sequenceNo ?? 0
      if (base === null || last !== snapshot.history.afterSequenceNo) {
        return false
      }
      history = snapshot.history.records.reduce(
        (state, record) => RollHistory.apply(state, { type: 'DiceRolled', record }),
        base,
      )
    }

    this.roomState = snapshot.room
    this.historyState = history
    this.session = snapshot.hostSessionId
    this.isReady = snapshot.ready

    return this.matches(snapshot.hashes)
  }

  /** イベントを1つ当てはめる。 */
  applyEvent(message: EventMessage): ApplyResult {
    const room = this.roomState
    const history = this.historyState
    if (room === null || history === null || message.version > room.version + 1) {
      return 'gap'
    }
    if (message.version <= room.version) {
      return 'duplicate'
    }

    this.roomState = applyRoomEvent(room, message.event)
    if (RollHistory.isHistoryEvent(message.event)) {
      this.historyState = RollHistory.apply(history, message.event)
    }

    return this.matches(message.hashes) ? 'applied' : 'mismatch'
  }

  setReady(ready: boolean): void {
    this.isReady = ready
  }

  /** 手元のハッシュがホストのものと一致するか。 */
  matches(hashes: SyncHashes): boolean {
    const own = this.hashes

    return (
      own !== null && own.stateHash === hashes.stateHash && own.historyHash === hashes.historyHash
    )
  }
}
