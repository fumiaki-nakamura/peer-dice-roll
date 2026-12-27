import { describe, expect, it } from 'vitest'
import { dropIndex, moved } from '../composables/useDragSort'

describe('moved', () => {
  it('1つを別の位置に動かし、ほかの順は変えない', () => {
    expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moved(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(moved(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
  })
})

describe('dropIndex', () => {
  // 高さの違う行（名前の入力中など）を含む
  const rows = [
    { top: 0, height: 40 },
    { top: 40, height: 80 },
    { top: 120, height: 40 },
  ]

  it('ほかの行の中央を越えたら入れ替わる', () => {
    expect(dropIndex(rows, 0, 0)).toBe(0)
    expect(dropIndex(rows, 0, 40)).toBe(0)
    expect(dropIndex(rows, 0, 41)).toBe(1)
    expect(dropIndex(rows, 0, 120)).toBe(2)
    expect(dropIndex(rows, 2, -40)).toBe(2)
    expect(dropIndex(rows, 2, -41)).toBe(1)
    expect(dropIndex(rows, 2, -120)).toBe(0)
  })
})
