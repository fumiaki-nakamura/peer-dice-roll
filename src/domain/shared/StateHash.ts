import type { Brand } from './brand'
import { DomainError } from './DomainError'
import { xxhash64 } from './xxhash64'

/**
 * ゲーム進行状況や履歴から計算する 64bit のハッシュ。16進の小文字16桁の文字列で持つ（07 の封筒でもこの形）。
 * イベントと ping に付け、ゲストの複製がホストとずれていないかを確かめる。
 */
export type StateHash = Brand<string, 'StateHash'>

const HEX16 = /^[0-9a-f]{16}$/
const encoder = new TextEncoder()

export const StateHash = {
  /** 16進の小文字16桁でなければ `INVALID_VALUE` で拒否する。 */
  of(value: string): StateHash {
    if (!HEX16.test(value)) {
      throw new DomainError('INVALID_VALUE', `ハッシュは16進の小文字16桁にする: ${value}`)
    }

    return value as StateHash
  },

  /** 文字列を UTF-8 にした xxHash64。呼び出し側は、項目の順序を固定し浮動小数点を含めない表現を渡す。 */
  ofText(text: string): StateHash {
    return xxhash64(encoder.encode(text)).toString(16).padStart(16, '0') as StateHash
  },
}
