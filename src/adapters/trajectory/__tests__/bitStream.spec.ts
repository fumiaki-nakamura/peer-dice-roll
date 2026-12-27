import { describe, expect, it } from 'vitest'
import { BitReader, BitWriter } from '../bitStream'

describe('BitWriter / BitReader', () => {
  it('幅の違う値を詰めて書き、同じ順に読める', () => {
    const values: [number, number][] = [
      [1, 1],
      [0b10, 2],
      [0x7fff, 15],
      [0, 3],
      [0x3fffffff, 30],
      [12345, 16],
      [5, 7],
    ]
    const totalBits = values.reduce((sum, [, bits]) => sum + bits, 0)
    const bytes = new Uint8Array(Math.ceil(totalBits / 8))
    const writer = new BitWriter(bytes)
    for (const [value, bits] of values) {
      writer.write(value, bits)
    }
    expect(writer.bitLength).toBe(totalBits)

    const reader = new BitReader(bytes)
    expect(values.map(([, bits]) => reader.read(bits))).toEqual(values.map(([value]) => value))
  })

  it('上位ビットから詰める', () => {
    const bytes = new Uint8Array(2)
    const writer = new BitWriter(bytes)
    writer.write(0b101, 3)
    writer.write(0b11111, 5)
    writer.write(1, 1)

    expect([...bytes]).toEqual([0b10111111, 0b10000000])
  })

  it('幅に入らない値・範囲外のビット数・足りない領域は拒否する', () => {
    const writer = new BitWriter(new Uint8Array(1))
    expect(() => writer.write(4, 2)).toThrow(RangeError)
    expect(() => writer.write(-1, 2)).toThrow(RangeError)
    expect(() => writer.write(0, 0)).toThrow(RangeError)
    expect(() => writer.write(0, 31)).toThrow(RangeError)
    writer.write(0, 8)
    expect(() => writer.write(0, 1)).toThrow(RangeError)

    const reader = new BitReader(new Uint8Array(1))
    reader.read(5)
    expect(() => reader.read(4)).toThrow(RangeError)
  })
})
