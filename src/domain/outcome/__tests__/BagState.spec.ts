import { describe, expect, it } from 'vitest'
import { DiceCount } from '../../shared/DiceCount'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { BagState } from '../BagState'
import { countOutcomes } from './countOutcomes'
import { seededRandom } from './fakeRandom'

function drawAll(bag: BagState) {
  return Array.from({ length: bag.remainingCount }, () => bag.draw())
}

describe('BagState', () => {
  it.each([
    [1, 6],
    [2, 36],
    [3, 216],
    [4, 1296],
  ])('ダイス %d 個・1組なら、全 %d 通りがちょうど1回ずつ出る', (diceCount, patterns) => {
    const bag = BagState.create(DiceCount.of(diceCount), 1, seededRandom(1))
    const counts = countOutcomes(drawAll(bag))

    expect(counts.size).toBe(patterns)
    expect([...counts.values()].every((count) => count === 1)).toBe(true)
    expect(bag.remainingCount).toBe(0)
  })

  it('組数の分だけ、各パターンが入る', () => {
    const bag = BagState.create(DiceCount.of(2), 3, seededRandom(1))

    expect(bag.remainingCount).toBe(108)
    expect([...countOutcomes(drawAll(bag)).values()].every((count) => count === 3)).toBe(true)
  })

  it('シャッフルされている（組み合わせの並び順のままではない）', () => {
    const bag = BagState.create(DiceCount.of(2), 1, seededRandom(1))
    const drawn = drawAll(bag).map((outcome) => outcome.faces.join(','))
    const sorted = [...drawn].sort()

    expect(drawn).not.toEqual(sorted)
    expect(drawn).not.toEqual([...sorted].reverse())
  })

  it('補充すると、残りに新しい組が足される', () => {
    const bag = BagState.create(DiceCount.of(1), 1, seededRandom(1))
    const before = [bag.draw(), bag.draw()]
    bag.refill(2, seededRandom(2))

    expect(bag.remainingCount).toBe(4 + 12)
    const counts = countOutcomes([...before, ...drawAll(bag)])
    expect([...counts.values()].every((count) => count === 3)).toBe(true)
  })

  it('5個以上は作れない（O-1）', () => {
    expectDomainError(() => BagState.create(DiceCount.of(5), 1, seededRandom(1)), 'BAG_DICE_LIMIT')
  })

  it('組数が範囲外なら拒否する', () => {
    expectDomainError(() => BagState.create(DiceCount.of(1), 0, seededRandom(1)), 'INVALID_VALUE')
  })

  it('空の袋からは引けない', () => {
    const bag = BagState.create(DiceCount.of(1), 1, seededRandom(1))
    drawAll(bag)

    expect(() => bag.draw()).toThrow()
  })

  it('同じ乱数列なら、同じ順に出る（O-5）', () => {
    const a = BagState.create(DiceCount.of(2), 1, seededRandom(42))
    const b = BagState.create(DiceCount.of(2), 1, seededRandom(42))

    expect(drawAll(a)).toEqual(drawAll(b))
  })
})

describe('BagState の保存と復元', () => {
  it('作り直した袋からは、元の袋と同じ順に引ける', () => {
    const original = BagState.create(DiceCount.of(2), 2, seededRandom(7))
    original.draw()
    original.draw()

    const restored = BagState.restore(JSON.parse(JSON.stringify(original.snapshot())))

    expect(restored.remainingCount).toBe(70)
    expect(drawAll(restored)).toEqual(drawAll(original))
  })

  it('組み合わせは、出目を6進数とみた番号で持つ', () => {
    const bag = BagState.restore({ diceCount: DiceCount.of(2), remaining: [8, 35, 0] })

    expect(drawAll(bag).map((outcome) => outcome.faces)).toEqual([
      [1, 1],
      [6, 6],
      [2, 3],
    ])
    expect(BagState.restore({ diceCount: DiceCount.of(2), remaining: [8] }).snapshot()).toEqual({
      diceCount: 2,
      remaining: [8],
    })
  })

  it('範囲外の番号や、5個以上のダイスは拒否する', () => {
    expectDomainError(
      () => BagState.restore({ diceCount: DiceCount.of(2), remaining: [36] }),
      'INVALID_VALUE',
    )
    expectDomainError(
      () => BagState.restore({ diceCount: DiceCount.of(2), remaining: [1.5] }),
      'INVALID_VALUE',
    )
    expectDomainError(
      () => BagState.restore({ diceCount: DiceCount.of(5), remaining: [] }),
      'BAG_DICE_LIMIT',
    )
  })
})
