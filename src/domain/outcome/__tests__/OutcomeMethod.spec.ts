import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { BagMethod, HybridMethod, OutcomeMethod, UniformMethod } from '../OutcomeMethod'

describe('BagMethod.create', () => {
  it('省いた項目は既定値（1組入れ、空になったら1組補充）にする', () => {
    expect(BagMethod.create()).toEqual({
      kind: 'bag',
      setCount: 1,
      refillThreshold: 0,
      refillSetCount: 1,
    })
  })

  it('指定した値を使う', () => {
    expect(BagMethod.create({ setCount: 100, refillThreshold: 5, refillSetCount: 2 })).toEqual({
      kind: 'bag',
      setCount: 100,
      refillThreshold: 5,
      refillSetCount: 2,
    })
  })

  it.each([
    { setCount: 0 },
    { setCount: 101 },
    { setCount: 1.5 },
    { refillThreshold: -1 },
    { refillThreshold: 0.5 },
    { refillSetCount: 0 },
    { refillSetCount: 101 },
  ])('範囲外の値は拒否する: %o', (params) => {
    expectDomainError(() => BagMethod.create(params), 'INVALID_VALUE')
  })
})

describe('HybridMethod.create', () => {
  it('既定はバッグ70%で、袋の設定はバッグ方式の既定と同じ', () => {
    expect(HybridMethod.create()).toEqual({
      kind: 'hybrid',
      bagPercent: 70,
      setCount: 1,
      refillThreshold: 0,
      refillSetCount: 1,
    })
  })

  it.each([{ bagPercent: -1 }, { bagPercent: 101 }, { bagPercent: 0.5 }, { setCount: 0 }])(
    '範囲外の値は拒否する（O-4）: %o',
    (params) => {
      expectDomainError(() => HybridMethod.create(params), 'INVALID_VALUE')
    },
  )
})

describe('OutcomeMethod.maxDiceCount', () => {
  it('一様ランダムは10個、バッグとハイブリッドは4個まで（O-1）', () => {
    expect(OutcomeMethod.maxDiceCount(UniformMethod.create())).toBe(10)
    expect(OutcomeMethod.maxDiceCount(BagMethod.create())).toBe(4)
    expect(OutcomeMethod.maxDiceCount(HybridMethod.create())).toBe(4)
  })
})

describe('OutcomeMethod.equals', () => {
  it('種類とパラメータがすべて同じなら等しい', () => {
    expect(OutcomeMethod.equals(UniformMethod.create(), UniformMethod.create())).toBe(true)
    expect(
      OutcomeMethod.equals(BagMethod.create({ setCount: 2 }), BagMethod.create({ setCount: 2 })),
    ).toBe(true)
  })

  it('種類かパラメータが違えば等しくない', () => {
    expect(OutcomeMethod.equals(UniformMethod.create(), BagMethod.create())).toBe(false)
    expect(OutcomeMethod.equals(HybridMethod.create(), HybridMethod.create())).toBe(true)
    expect(OutcomeMethod.equals(HybridMethod.create(), BagMethod.create())).toBe(false)
    expect(OutcomeMethod.equals(BagMethod.create(), HybridMethod.create())).toBe(false)
    expect(
      OutcomeMethod.equals(HybridMethod.create(), HybridMethod.create({ bagPercent: 50 })),
    ).toBe(false)
    expect(OutcomeMethod.equals(HybridMethod.create(), HybridMethod.create({ setCount: 2 }))).toBe(
      false,
    )
    expect(OutcomeMethod.equals(BagMethod.create(), UniformMethod.create())).toBe(false)
    expect(OutcomeMethod.equals(BagMethod.create(), BagMethod.create({ setCount: 2 }))).toBe(false)
    expect(OutcomeMethod.equals(BagMethod.create(), BagMethod.create({ refillThreshold: 1 }))).toBe(
      false,
    )
    expect(OutcomeMethod.equals(BagMethod.create(), BagMethod.create({ refillSetCount: 2 }))).toBe(
      false,
    )
  })
})
