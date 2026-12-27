import { describe, expect, it } from 'vitest'
import { AnimationSeed } from '../../../../domain/shared/AnimationSeed'
import { XorShift32 } from '../XorShift32'

describe('XorShift32', () => {
  it('同じシードなら同じ列、違うシードなら違う列', () => {
    const sequence = (seed: number) => {
      const random = new XorShift32(AnimationSeed.of(seed))

      return Array.from({ length: 5 }, () => random.next())
    }

    expect(sequence(42)).toEqual(sequence(42))
    expect(sequence(42)).not.toEqual(sequence(43))
  })

  it('[0, 1) と [min, max) に収まる（32bit の最大の種でも）', () => {
    const random = new XorShift32(AnimationSeed.of(0xffffffff))
    for (let index = 0; index < 1000; index++) {
      const value = random.next()
      const ranged = random.between(-15, -5)

      expect(value >= 0 && value < 1).toBe(true)
      expect(ranged >= -15 && ranged < -5).toBe(true)
    }
  })
})
