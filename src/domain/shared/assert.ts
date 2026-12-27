import { DomainError } from './DomainError'

/** 32bit 符号なし整数の最大値。軌跡のヘッダーの u32 の項目に使う。 */
export const UINT32_MAX = 0xffffffff

/** `value` が `min` 以上 `max` 以下の整数でなければ `INVALID_VALUE` で拒否する。 */
export function requireIntegerInRange(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new DomainError('INVALID_VALUE', `${name} は ${min}〜${max} の整数にする: ${value}`)
  }
}
