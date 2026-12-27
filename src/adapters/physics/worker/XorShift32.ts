import type { AnimationSeed } from '../../../domain/shared/AnimationSeed'

/**
 * 演出シードから初期配置・初速・回転を決める乱数（32bit の xorshift）。
 * 同じシードなら同じ列になるので、不具合の調査でシードから軌跡を作り直せる（09 の1章）。
 */
export class XorShift32 {
  private state: number

  /** 演出シードは0以外（0 を種にすると0が続く）。 */
  constructor(seed: AnimationSeed) {
    this.state = seed >>> 0
  }

  /** [0, 1) の数。 */
  next(): number {
    let state = this.state
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    this.state = state >>> 0

    return this.state / 2 ** 32
  }

  /** [min, max) の数。 */
  between(min: number, max: number): number {
    return min + (max - min) * this.next()
  }
}
