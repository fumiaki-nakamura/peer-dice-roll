/**
 * 0 以上 1 未満の一様乱数を返す乱数源。
 *
 * テストで結果を固定できるように、出目生成器へ外から渡す（O-5）。
 */
export interface RandomSource {
  next(): number
}

/** `Math.random` による乱数源。 */
export const mathRandomSource: RandomSource = {
  next: () => Math.random(),
}

/** 0 以上 `n` 未満の整数を返す。 */
export function randomInt(rng: RandomSource, n: number): number {
  return Math.floor(rng.next() * n)
}
