import type { Brand } from './brand'
import { UINT32_MAX, requireIntegerInRange } from './assert'

/** ホストのセッションの中で軌跡を識別する番号。1から順に振る（T-6）。 */
export type TrajectoryId = Brand<number, 'TrajectoryId'>

export const TrajectoryId = {
  FIRST: 1 as TrajectoryId,

  /** 1以上の 32bit 符号なし整数でなければ `INVALID_VALUE` で拒否する。 */
  of(value: number): TrajectoryId {
    requireIntegerInRange('軌跡 ID', value, TrajectoryId.FIRST, UINT32_MAX)

    return value as TrajectoryId
  },
}
