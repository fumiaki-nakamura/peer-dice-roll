import { describe, expect, it } from 'vitest'
import { StateHash } from '../StateHash'
import { xxhash64 } from '../xxhash64'
import { expectDomainError } from './expectDomainError'

const encoder = new TextEncoder()

describe('xxhash64（シード0）', () => {
  // 公開されている実装の既知の値（32バイト以上の経路と、8・4・1バイトずつの端数の経路を通す）
  it.each([
    ['', 0xef46db3751d8e999n],
    ['a', 0xd24ec4f1a98c6e5bn],
    ['abc', 0x44bc2cf5ad770999n],
    ['Nobody inspects the spammish repetition', 0xfbcea83c8a378bf1n],
  ])('%j', (text, expected) => {
    expect(xxhash64(encoder.encode(text))).toBe(expected)
  })

  it('配列の一部（オフセット付きのビュー）でも、同じ内容なら同じ値になる', () => {
    const whole = encoder.encode('xxNobody inspects the spammish repetitionxx')
    const part = whole.subarray(2, whole.length - 2)

    expect(xxhash64(part)).toBe(0xfbcea83c8a378bf1n)
  })
})

describe('StateHash', () => {
  it('16進の小文字16桁にする。先頭の0も残す', () => {
    expect(StateHash.ofText('')).toBe('ef46db3751d8e999')
    expect(StateHash.ofText('Nobody inspects the spammish repetition')).toBe('fbcea83c8a378bf1')
    expect(StateHash.ofText('あ')).toMatch(/^[0-9a-f]{16}$/)
  })

  it('16進の小文字16桁でなければ拒否する', () => {
    expect(StateHash.of('0123456789abcdef')).toBe('0123456789abcdef')
    for (const value of ['', '0123456789ABCDEF', '0123456789abcde', '0123456789abcdefg']) {
      expectDomainError(() => StateHash.of(value), 'INVALID_VALUE')
    }
  })
})
