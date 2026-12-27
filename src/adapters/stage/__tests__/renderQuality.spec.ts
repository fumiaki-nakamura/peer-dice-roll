import { describe, expect, it } from 'vitest'
import { estimateQuality } from '../renderQuality'

describe('estimateQuality（利用者がまだ選んでいないときの描画の品質。Q-42）', () => {
  it.each<[string, { deviceMemory?: number; hardwareConcurrency?: number }, string]>([
    ['手がかりがなければ標準', {}, 'standard'],
    [
      'メモリが多くコアも多ければ標準（高は選んだときだけ）',
      { deviceMemory: 8, hardwareConcurrency: 8 },
      'standard',
    ],
    ['メモリが 2GB 以下なら低', { deviceMemory: 2, hardwareConcurrency: 8 }, 'low'],
    ['コアが 4 以下なら低', { hardwareConcurrency: 4 }, 'low'],
    [
      'iOS の Safari（メモリが分からない）でコアが多ければ標準',
      { hardwareConcurrency: 6 },
      'standard',
    ],
  ])('%s', (_, hints, expected) => {
    expect(estimateQuality(hints)).toBe(expected)
  })
})
