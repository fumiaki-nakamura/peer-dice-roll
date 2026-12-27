import { requireIntegerInRange } from '../shared/assert'
import { DiceCount } from '../shared/DiceCount'

/** 一様ランダム: 各ダイスを独立に等確率で決める。 */
export type UniformMethod = { readonly kind: 'uniform' }

/** バッグ: 出目の組の全パターンを袋に入れ、引くたびに取り除く。偏りが小さい。 */
export type BagMethod = {
  readonly kind: 'bag'
  /** 最初に袋へ入れる組数（全パターンを何組入れるか）。 */
  readonly setCount: number
  /** 残りがこの数以下になったら、引く前に補充する（O-3）。 */
  readonly refillThreshold: number
  /** 補充するときに足す組数。 */
  readonly refillSetCount: number
}

/** 袋の設定（バッグとハイブリッドで共通）。 */
export type BagParams = Omit<BagMethod, 'kind'>

/**
 * ハイブリッド: 振るたびに、決めた割合でバッグか一様ランダムのどちらかを選び、その方式で決める。
 * 一様ランダムで決めた回は、袋を減らさない。
 */
export type HybridMethod = BagParams & {
  readonly kind: 'hybrid'
  /** バッグで決める割合（%）。残りは一様ランダムで決める（O-4）。 */
  readonly bagPercent: number
}

/** 出目の組をどう決めるか（UC-14）。 */
export type OutcomeMethod = UniformMethod | BagMethod | HybridMethod

export const UniformMethod = {
  create(): UniformMethod {
    return Object.freeze({ kind: 'uniform' })
  },
}

export const BagMethod = {
  SET_COUNT_MIN: 1,
  SET_COUNT_MAX: 100,
  /** バッグ方式で振れるダイス数の上限（6^4 = 1,296 通り。O-1）。 */
  MAX_DICE_COUNT: 4 as DiceCount,

  /**
   * 省いた項目は旧実装と同じ既定値（1組入れ、空になったら1組補充する）にする。
   * 組数は1〜100、閾値は0以上の整数でなければ `INVALID_VALUE` で拒否する。
   */
  create(params: Partial<BagParams> = {}): BagMethod {
    const { setCount = 1, refillThreshold = 0, refillSetCount = 1 } = params

    requireIntegerInRange('setCount', setCount, BagMethod.SET_COUNT_MIN, BagMethod.SET_COUNT_MAX)
    requireIntegerInRange('refillThreshold', refillThreshold, 0, Number.MAX_SAFE_INTEGER)
    requireIntegerInRange(
      'refillSetCount',
      refillSetCount,
      BagMethod.SET_COUNT_MIN,
      BagMethod.SET_COUNT_MAX,
    )

    return Object.freeze({ kind: 'bag', setCount, refillThreshold, refillSetCount })
  },
}

export const HybridMethod = {
  BAG_PERCENT_MIN: 0,
  BAG_PERCENT_MAX: 100,
  /** 省いたときの割合。旧実装で例に挙げていた「70% バッグ、30% ランダム」に合わせる。 */
  DEFAULT_BAG_PERCENT: 70,

  /** 割合は0〜100の整数でなければ `INVALID_VALUE` で拒否する（O-4）。袋の設定は `BagMethod.create` と同じ。 */
  create(params: Partial<Omit<HybridMethod, 'kind'>> = {}): HybridMethod {
    const { bagPercent = HybridMethod.DEFAULT_BAG_PERCENT, ...bagParams } = params
    requireIntegerInRange(
      'bagPercent',
      bagPercent,
      HybridMethod.BAG_PERCENT_MIN,
      HybridMethod.BAG_PERCENT_MAX,
    )

    return Object.freeze({ ...BagMethod.create(bagParams), kind: 'hybrid', bagPercent })
  },
}

function sameBagParams(a: BagParams, b: BagParams): boolean {
  return (
    a.setCount === b.setCount &&
    a.refillThreshold === b.refillThreshold &&
    a.refillSetCount === b.refillSetCount
  )
}

export const OutcomeMethod = {
  /** この方式で振れるダイス数の上限。ダイス数の選択肢を絞るのに使う（UC-13）。 */
  maxDiceCount(method: OutcomeMethod): DiceCount {
    switch (method.kind) {
      case 'uniform':
        return DiceCount.MAX
      case 'bag':
      case 'hybrid':
        return BagMethod.MAX_DICE_COUNT
    }
  },

  /** 種類とパラメータがすべて同じか。 */
  equals(a: OutcomeMethod, b: OutcomeMethod): boolean {
    switch (a.kind) {
      case 'uniform':
        return b.kind === 'uniform'
      case 'bag':
        return b.kind === 'bag' && sameBagParams(a, b)
      case 'hybrid':
        return b.kind === 'hybrid' && a.bagPercent === b.bagPercent && sameBagParams(a, b)
    }
  },
}
