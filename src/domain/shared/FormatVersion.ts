import type { Brand } from './brand'
import { requireIntegerInRange } from './assert'

/**
 * 軌跡のバイナリ形式の版（ヘッダーの u8）。形式・物理パラメータ・トレイの形状を変えたら上げる。
 * 違う版の端末どうしでは再生できない。
 */
export type FormatVersion = Brand<number, 'FormatVersion'>

export const FormatVersion = {
  /** 1〜255 の整数でなければ `INVALID_VALUE` で拒否する。 */
  of(value: number): FormatVersion {
    requireIntegerInRange('データ形式の版', value, 1, 255)

    return value as FormatVersion
  },
}
