import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { toggleSamplePacking } from '../packedSample'

const ascii = (bytes: ArrayBuffer, start: number, end: number) =>
  new TextDecoder('latin1').decode(bytes.slice(start, end))

describe('効果音の素材', () => {
  const packed = new Uint8Array(readFileSync('src/adapters/sound/impact.bin')).buffer

  it('置いてあるファイルは、そのままでは音声として読めず、戻すと WAV になる', () => {
    expect(ascii(packed, 0, 4)).not.toBe('RIFF')

    const wav = toggleSamplePacking(packed)
    expect(ascii(wav, 0, 4)).toBe('RIFF')
    expect(ascii(wav, 8, 12)).toBe('WAVE')
    expect(new DataView(wav).getUint32(4, true)).toBe(wav.byteLength - 8)
  })

  it('2回かけると元に戻る', () => {
    expect(new Uint8Array(toggleSamplePacking(toggleSamplePacking(packed)))).toEqual(
      new Uint8Array(packed),
    )
  })
})
