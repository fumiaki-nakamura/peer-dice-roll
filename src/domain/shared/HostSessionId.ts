import type { Brand } from './brand'
import { UINT32_MAX, requireIntegerInRange } from './assert'

/** ホストを起動するたびに変わる番号（32bit の乱数）。リロード前の軌跡と混同しないために使う。 */
export type HostSessionId = Brand<number, 'HostSessionId'>

export const HostSessionId = {
  /** 32bit 符号なし整数でなければ `INVALID_VALUE` で拒否する。 */
  of(value: number): HostSessionId {
    requireIntegerInRange('ホストセッション ID', value, 0, UINT32_MAX)

    return value as HostSessionId
  },
}
