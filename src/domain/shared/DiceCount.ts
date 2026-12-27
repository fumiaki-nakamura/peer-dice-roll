import type { Brand } from './brand'
import { requireIntegerInRange } from './assert'

/** 1回に振るダイスの個数。 */
export type DiceCount = Brand<number, 'DiceCount'>

export const DiceCount = {
  MIN: 1 as DiceCount,
  /** 3D の初期配置のテーブルが10個まで対応しているため。 */
  MAX: 10 as DiceCount,

  /** 1〜10 の整数でなければ `INVALID_VALUE` で拒否する。 */
  of(value: number): DiceCount {
    requireIntegerInRange('ダイス数', value, DiceCount.MIN, DiceCount.MAX)

    return value as DiceCount
  },
}
