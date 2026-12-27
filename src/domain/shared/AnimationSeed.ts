import type { Brand } from './brand'
import { UINT32_MAX, requireIntegerInRange } from './assert'

/**
 * ホストが軌跡を作るときに、初期配置・初速・回転を決める乱数の種。
 * 軌跡のヘッダーに調査用として残す。
 */
export type AnimationSeed = Brand<number, 'AnimationSeed'>

export const AnimationSeed = {
  /** 0 以外の 32bit 符号なし整数でなければ `INVALID_VALUE` で拒否する（XorShift は0を種にできない）。 */
  of(value: number): AnimationSeed {
    requireIntegerInRange('演出シード', value, 1, UINT32_MAX)

    return value as AnimationSeed
  },
}
