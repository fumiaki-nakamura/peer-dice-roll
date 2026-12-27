import { describe, expect, it } from 'vitest'
import { qrCodeDataUrl } from '../qrCode'

const PREFIX = 'data:image/svg+xml;charset=utf-8,'

describe('qrCodeDataUrl', () => {
  it('招待リンクを、SVG の QR コードの data URL にする', async () => {
    const url = await qrCodeDataUrl('https://example.github.io/peer-dice-roll/?h=p2pdice-1&t=tok')

    expect(url.startsWith(PREFIX)).toBe(true)
    const svg = decodeURIComponent(url.slice(PREFIX.length))
    expect(svg).toMatch(/^<svg[^>]*viewBox="0 0 \d+ \d+"/)
    expect(svg).toContain('<path')
  })

  it('同じリンクなら同じ画像、違うリンクなら違う画像になる', async () => {
    const first = await qrCodeDataUrl('https://example.github.io/peer-dice-roll/?h=1')

    expect(await qrCodeDataUrl('https://example.github.io/peer-dice-roll/?h=1')).toBe(first)
    expect(await qrCodeDataUrl('https://example.github.io/peer-dice-roll/?h=2')).not.toBe(first)
  })
})
