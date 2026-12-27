import { describe, expect, it } from 'vitest'
import { qualityOfRtt, worstQuality } from '../connectionQuality'

describe('qualityOfRtt（UC-22）', () => {
  it.each([
    [0, 3],
    [299, 3],
    [300, 2],
    [999, 2],
    [1000, 1],
    [5000, 1],
  ] as const)('往復 %ims なら %i 本', (rtt, quality) => {
    expect(qualityOfRtt(rtt)).toBe(quality)
  })
})

describe('worstQuality', () => {
  it('いちばん悪い品質。接続がなければ null', () => {
    expect(worstQuality([3, 1, 2])).toBe(1)
    expect(worstQuality([3, 0])).toBe(0)
    expect(worstQuality([])).toBeNull()
  })
})
