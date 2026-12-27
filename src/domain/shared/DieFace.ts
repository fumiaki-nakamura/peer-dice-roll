import type { Brand } from './brand'
import { requireIntegerInRange } from './assert'

/** 1つのダイスの上の面の値（d6 のみ）。 */
export type DieFace = Brand<number, 'DieFace'>

export const DieFace = {
  MIN: 1 as DieFace,
  MAX: 6 as DieFace,
  /** すべての目（小さい順）。 */
  ALL: Object.freeze([1, 2, 3, 4, 5, 6]) as readonly DieFace[],

  /** 1〜6 の整数でなければ `INVALID_VALUE` で拒否する。 */
  of(value: number): DieFace {
    requireIntegerInRange('出目', value, DieFace.MIN, DieFace.MAX)

    return value as DieFace
  },
}
