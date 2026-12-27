/** 1回に読み書きできるビット数の上限（JS のビット演算は32bit なので、符号に掛からない範囲）。 */
const MAX_BITS = 30

function requireBits(bits: number): void {
  if (!Number.isInteger(bits) || bits < 1 || bits > MAX_BITS) {
    throw new RangeError(`ビット数は 1〜${MAX_BITS}: ${bits}`)
  }
}

/** 符号なし整数を、ビット単位で詰めて書く（各値を上位ビットから。バイトの中も上位ビットから埋める）。 */
export class BitWriter {
  private readonly bytes: Uint8Array
  private position = 0

  /** `bytes` は0で埋まっていること（ビットを OR で書き込むため）。 */
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  /** 書いたビット数。 */
  get bitLength(): number {
    return this.position
  }

  write(value: number, bits: number): void {
    requireBits(bits)
    if (!Number.isInteger(value) || value < 0 || value >= 2 ** bits) {
      throw new RangeError(`${bits}ビットに入らない値: ${value}`)
    }
    if (this.position + bits > this.bytes.length * 8) {
      throw new RangeError('書き込み先が足りない')
    }

    let remaining = bits
    while (remaining > 0) {
      const index = this.position >>> 3
      const free = 8 - (this.position & 7)
      const take = Math.min(free, remaining)
      const chunk = (value >>> (remaining - take)) & ((1 << take) - 1)
      this.bytes[index] = this.bytes[index]! | (chunk << (free - take))
      this.position += take
      remaining -= take
    }
  }
}

/** `BitWriter` で書いた符号なし整数を、同じ順に読む。 */
export class BitReader {
  private readonly bytes: Uint8Array
  private position = 0

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  read(bits: number): number {
    requireBits(bits)
    if (this.position + bits > this.bytes.length * 8) {
      throw new RangeError('読み出し元が足りない')
    }

    let value = 0
    let remaining = bits
    while (remaining > 0) {
      const index = this.position >>> 3
      const free = 8 - (this.position & 7)
      const take = Math.min(free, remaining)
      const chunk = (this.bytes[index]! >>> (free - take)) & ((1 << take) - 1)
      value = (value << take) | chunk
      this.position += take
      remaining -= take
    }

    return value
  }
}
