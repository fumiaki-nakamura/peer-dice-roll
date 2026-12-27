/** ID や招待トークンを作るための乱数（テストでは決まった値を返すものに差し替える）。 */
export type Randomness = {
  /** UUID v4（端末 ID・プレイヤー ID・ルーム ID・ロール ID）。 */
  readonly uuid: () => string
  /** 32bit 符号なし整数（ホストセッション ID）。 */
  readonly uint32: () => number
  /** 招待トークン（英数字・ハイフン・下線。推測されない長さ）。 */
  readonly token: () => string
}

const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/**
 * UUID v4 を作る。`crypto.randomUUID()` は安全なコンテキスト（HTTPS か localhost）でしか使えないので、
 * どこでも使える `crypto.getRandomValues()` から組み立てる（開発中に LAN の http でスマホからつなぐときも動くように）。
 */
function uuidV4(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x40 // 版（4）
  bytes[8] = (bytes[8]! & 0x3f) | 0x80 // 変種（RFC 4122）
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** ブラウザの Web Crypto による乱数。 */
export const browserRandomness: Randomness = {
  uuid: uuidV4,
  uint32: () => crypto.getRandomValues(new Uint32Array(1))[0]!,
  token: () =>
    // 64文字から22文字を選ぶ（132bit）。64 は 256 を割り切るので、偏りはない
    Array.from(
      crypto.getRandomValues(new Uint8Array(22)),
      (byte) => TOKEN_ALPHABET[byte % 64],
    ).join(''),
}
