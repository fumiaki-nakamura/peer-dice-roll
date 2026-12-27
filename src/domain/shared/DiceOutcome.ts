import { requireIntegerInRange } from './assert'
import { DiceCount } from './DiceCount'
import { DieFace } from './DieFace'

/**
 * 1回のロールで出た出目の並び。
 *
 * 並び順に意味がある（演出で左から並べ、軌跡のダイスの番号と対応する）。
 * 変更できない（凍結した）オブジェクトなので、同じものを使い回してよい。
 */
export type DiceOutcome = { readonly faces: readonly DieFace[] }

export const DiceOutcome = {
  /** 出目の数がダイス数の範囲（1〜10）にないか、出目が1〜6でなければ `INVALID_VALUE` で拒否する。 */
  of(faces: readonly number[]): DiceOutcome {
    requireIntegerInRange('出目の数', faces.length, DiceCount.MIN, DiceCount.MAX)

    return Object.freeze({ faces: Object.freeze(faces.map((face) => DieFace.of(face))) })
  },

  /** 出目の合計。 */
  sum(outcome: DiceOutcome): number {
    return outcome.faces.reduce((total, face) => total + face, 0)
  },
}
