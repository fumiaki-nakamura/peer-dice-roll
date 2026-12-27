import { describe, expect, it, vi } from 'vitest'
import { createBrowserShareSheet } from '../BrowserShareSheet'

const CONTENT = { title: 'P2Pダイス', url: 'https://example.github.io/peer-dice-roll/?h=1' }

describe('createBrowserShareSheet', () => {
  it('Web Share がなければ、共有できない（ボタンを出さない）', async () => {
    const sheet = createBrowserShareSheet({})

    expect(sheet.available).toBe(false)
    expect(await sheet.share(CONTENT)).toBe('failed')
  })

  it('共有の画面に、題名とリンクを渡す', async () => {
    const share = vi.fn(async () => {})
    const sheet = createBrowserShareSheet({ share })

    expect(sheet.available).toBe(true)
    expect(await sheet.share(CONTENT)).toBe('shared')
    expect(share).toHaveBeenCalledWith(CONTENT)
  })

  it('利用者が閉じたら取り消し、それ以外の失敗は失敗として返す（投げない）', async () => {
    const cancelled = createBrowserShareSheet({
      share: () => Promise.reject(new DOMException('cancelled', 'AbortError')),
    })
    const denied = createBrowserShareSheet({
      share: () => Promise.reject(new DOMException('denied', 'NotAllowedError')),
    })

    expect(await cancelled.share(CONTENT)).toBe('cancelled')
    expect(await denied.share(CONTENT)).toBe('failed')
  })

  it('渡す中身を共有できないと言われたら、共有の画面を出さない', async () => {
    const share = vi.fn(async () => {})
    const sheet = createBrowserShareSheet({ share, canShare: () => false })

    expect(await sheet.share(CONTENT)).toBe('failed')
    expect(share).not.toHaveBeenCalled()
  })
})
