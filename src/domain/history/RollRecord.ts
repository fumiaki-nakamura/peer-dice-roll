import type { OutcomeMethod } from '../outcome/OutcomeMethod'
import type { DiceOutcome } from '../shared/DiceOutcome'
import type { PlayerId } from '../shared/PlayerId'
import type { PlayerName } from '../shared/PlayerName'
import type { RollId } from '../shared/RollId'
import type { StateHash } from '../shared/StateHash'
import type { TrajectoryRef } from '../shared/TrajectoryRef'

/** 1回のロールの記録。追記だけで、個別に編集・削除しない（H-1）。 */
export type RollRecord = {
  readonly rollId: RollId
  /** 1から順に振る番号。履歴のリセットで1に戻る（H-2）。 */
  readonly sequenceNo: number
  /** 振った時刻（エポックからのミリ秒。整数）。 */
  readonly rolledAt: number
  /** 誰として振ったか。 */
  readonly playerId: PlayerId
  /** 振った時点の名前（H-9）。 */
  readonly playerName: PlayerName
  /** 実際に振った人。ホストの代理ロールなら、ホストの主プレイヤー。 */
  readonly rolledBy: PlayerId
  /** 振った時点の名前（H-9）。 */
  readonly rolledByName: PlayerName
  /** 順番制ならそのときのラウンド。フリーなら `null`。 */
  readonly round: number | null
  /** 取り消して振り直したなら、置き換えた記録（H-5）。 */
  readonly replaces: RollId | null
  readonly outcome: DiceOutcome
  readonly methodKind: OutcomeMethod['kind']
  readonly trajectory: TrajectoryRef
  /** 直前の記録の連鎖ハッシュと、この記録の内容から計算したハッシュ（H-6）。 */
  readonly chainHash: StateHash
}

/** ロールのときに RollService が作る、通し番号と連鎖ハッシュを付ける前の記録。 */
export type RollDraft = Omit<RollRecord, 'sequenceNo' | 'chainHash'>

/**
 * 連鎖ハッシュに使う、記録の正規化した表現。項目の順序を固定し、浮動小数点を含めない（07 の 1.1）。
 * 項目を足したり順序を変えたりしたら、ホストとゲストで版をそろえる必要がある。
 */
export function canonicalRollRecord(record: Omit<RollRecord, 'chainHash'>): string {
  return JSON.stringify([
    record.sequenceNo,
    record.rollId,
    record.rolledAt,
    record.playerId,
    record.playerName,
    record.rolledBy,
    record.rolledByName,
    record.round,
    record.replaces,
    record.outcome.faces,
    record.methodKind,
    record.trajectory.hostSessionId,
    record.trajectory.trajectoryId,
  ])
}
