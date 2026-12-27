import { describe, expect, it } from 'vitest'
import { DiceCount } from '../DiceCount'
import { DiceOutcome } from '../DiceOutcome'
import { DieFace } from '../DieFace'
import { expectDomainError } from './expectDomainError'

describe('DiceCount', () => {
  it.each([1, 5, 10])('%d は受け付ける', (value) => {
    expect(DiceCount.of(value)).toBe(value)
  })

  it.each([0, 11, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('%d は拒否する', (value) => {
    expectDomainError(() => DiceCount.of(value), 'INVALID_VALUE')
  })
})

describe('DieFace', () => {
  it.each([1, 6])('%d は受け付ける', (value) => {
    expect(DieFace.of(value)).toBe(value)
  })

  it.each([0, 7, 2.5, Number.NaN])('%d は拒否する', (value) => {
    expectDomainError(() => DieFace.of(value), 'INVALID_VALUE')
  })

  it('ALL は1〜6を小さい順に並べたもの', () => {
    expect(DieFace.ALL).toEqual([1, 2, 3, 4, 5, 6])
  })
})

describe('DiceOutcome', () => {
  it('並び順を保ち、合計を求められる', () => {
    const outcome = DiceOutcome.of([6, 1, 3])

    expect(outcome.faces).toEqual([6, 1, 3])
    expect(DiceOutcome.sum(outcome)).toBe(10)
  })

  it('渡した配列を書き換えても影響を受けず、変更できない', () => {
    const faces = [2, 4]
    const outcome = DiceOutcome.of(faces)
    faces[0] = 5

    expect(outcome.faces).toEqual([2, 4])
    expect(Object.isFrozen(outcome)).toBe(true)
    expect(Object.isFrozen(outcome.faces)).toBe(true)
  })

  it('出目の数は1〜10個', () => {
    expect(DiceOutcome.of(Array.from({ length: 10 }, () => 1)).faces).toHaveLength(10)
    expectDomainError(() => DiceOutcome.of([]), 'INVALID_VALUE')
    expectDomainError(() => DiceOutcome.of(Array.from({ length: 11 }, () => 1)), 'INVALID_VALUE')
  })

  it('1〜6 以外の出目は拒否する', () => {
    expectDomainError(() => DiceOutcome.of([1, 7]), 'INVALID_VALUE')
  })
})
