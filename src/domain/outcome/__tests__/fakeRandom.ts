import type { RandomSource } from '../RandomSource'

/** 与えた値を順に返す。使い切ったら先頭に戻る。 */
export function sequenceRandom(values: readonly number[]): RandomSource {
  let index = 0

  return {
    next() {
      const value = values[index % values.length]!
      index++

      return value
    },
  }
}

/** シード付きの乱数源（mulberry32）。同じシードなら同じ列を返す。 */
export function seededRandom(seed: number): RandomSource {
  let state = seed >>> 0

  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)

      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    },
  }
}
