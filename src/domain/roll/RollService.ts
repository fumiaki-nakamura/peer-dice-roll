import { type HistoryState, RollHistory } from '../history/RollHistory'
import type { RollRecord } from '../history/RollRecord'
import type { OutcomeGenerator } from '../outcome/OutcomeGenerator'
import type { Room } from '../room/Room'
import type { StampedRoomEvent } from '../room/RoomEvent'
import { requireIntegerInRange } from '../shared/assert'
import type { DeviceId } from '../shared/DeviceId'
import { DomainError } from '../shared/DomainError'
import type { PlayerId } from '../shared/PlayerId'
import type { PlayerName } from '../shared/PlayerName'
import type { RollId } from '../shared/RollId'
import type { PooledTrajectory, TrajectoryPool } from '../trajectory/TrajectoryPool'

/** ロール中（R-26）の長さを決める時間。 */
export type RollTiming = {
  /** ホストが自分の再生の開始を遅らせる時間（片道の遅延の見込み。`VITE_ROLL_START_DELAY_MS`。Q-39）。ソロでは使わない。 */
  readonly startDelayMs: number
  /** 軌跡を最後まで再生した後、合計を確定表示しておく時間。 */
  readonly settleMs: number
}

export type RollRequest = {
  /** 振った端末。 */
  readonly actor: DeviceId
  /** 誰として振るか。 */
  readonly playerId: PlayerId
  /** ホストの代理ロール（UC-16）。 */
  readonly onBehalf?: boolean
  /** いまオンラインのゲスト端末（ホスト端末は含めない）。準備中かどうかの判定に使う（T-5, T-9）。 */
  readonly onlineGuests: Iterable<DeviceId>
  /** いまのロール履歴。通し番号と連鎖ハッシュを付けるのに使う。 */
  readonly history: HistoryState
  readonly rollId: RollId
  /** 受け付けた時刻（エポックからのミリ秒）。記録の時刻とロール中の判定に使う。 */
  readonly now: number
}

export type RollResult = {
  /** 全員に配り、ホストの履歴にも当てはめるイベント（`DiceRolled`）。 */
  readonly events: readonly StampedRoomEvent[]
  readonly record: RollRecord
  /** 再生に使う軌跡。プールからは取り出し済み。 */
  readonly trajectory: PooledTrajectory
}

/**
 * ロールする（ドメインサービス）。ルーム・出目生成器・軌跡プール・ロール履歴をまたぐ操作をまとめる。ホストだけが使う。
 *
 * 拒否するときに、バッグの中身や軌跡を無駄に減らさないよう、判定をすべて済ませてから使う:
 * 1. ルームの判定（R-7, R-8, R-13, R-24 など）
 * 2. ロール中でないか（R-26）
 * 3. 準備中でないか（T-9）
 * 4. 出目生成器から出目の組を作る（出目先行。軌跡とは無関係）
 * 5. 軌跡プールから軌跡を取り出す（T-4, T-5）
 * 6. 記録を作り、ルームに記録する
 *
 * 返したイベントは、呼び出し側がホストの履歴に当てはめてから全員に配る。
 */
export class RollService {
  private readonly room: Room
  private readonly generator: OutcomeGenerator
  private readonly pool: TrajectoryPool
  private readonly timing: RollTiming
  /** この時刻（エポックからのミリ秒）までロール中。ルームの状態には含めない（ホストだけの一時的な状態）。 */
  private busyUntil = 0

  constructor(params: {
    room: Room
    generator: OutcomeGenerator
    pool: TrajectoryPool
    timing: RollTiming
  }) {
    requireIntegerInRange(
      '再生開始の待ち時間',
      params.timing.startDelayMs,
      0,
      Number.MAX_SAFE_INTEGER,
    )
    requireIntegerInRange('確定表示の時間', params.timing.settleMs, 0, Number.MAX_SAFE_INTEGER)

    this.room = params.room
    this.generator = params.generator
    this.pool = params.pool
    this.timing = params.timing
  }

  /** ロール中か（R-26）。進行ルールや代理ロールかどうかに関係なく、ロール中は次のロールを受け付けない。 */
  isRolling(now: number): boolean {
    return now < this.busyUntil
  }

  roll(request: RollRequest): RollResult {
    const options = { onBehalf: request.onBehalf === true }
    const permit = this.room.assertCanRoll(request.actor, request.playerId, options)

    if (this.isRolling(request.now)) {
      throw new DomainError('ROLL_IN_PROGRESS', 'ほかのロールの演出が終わっていない')
    }

    const { diceCount } = this.room.state.diceSettings
    const onlineGuests = [...request.onlineGuests]
    if (!this.pool.isReady(diceCount, onlineGuests)) {
      throw new DomainError('NOT_READY', 'オンラインの全端末が受け取り済みの軌跡がない')
    }

    const outcome = this.generator.next(diceCount)
    const trajectory = this.pool.take(diceCount, onlineGuests)
    if (trajectory === null) {
      throw new Error('準備できていたはずの軌跡を取り出せなかった')
    }

    const record = RollHistory.createRecord(request.history, {
      rollId: request.rollId,
      rolledAt: request.now,
      playerId: request.playerId,
      playerName: this.nameOf(request.playerId),
      rolledBy: permit.rolledBy,
      rolledByName: this.nameOf(permit.rolledBy),
      round: permit.round,
      replaces: permit.replaces,
      outcome,
      methodKind: this.generator.method.kind,
      trajectory: { hostSessionId: this.pool.hostSessionId, trajectoryId: trajectory.trajectoryId },
    })
    const events = this.room.markRolled(request.actor, record, options)

    const startDelayMs = this.room.state.solo ? 0 : this.timing.startDelayMs
    this.busyUntil = request.now + startDelayMs + trajectory.durationMs + this.timing.settleMs

    return { events, record, trajectory }
  }

  private nameOf(playerId: PlayerId): PlayerName {
    const player = this.room.state.players.find((candidate) => candidate.playerId === playerId)
    if (player === undefined) {
      throw new Error(`ルームにいないプレイヤー: ${playerId}`)
    }

    return player.name
  }
}
