// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserFileSaver } from '../BrowserFileSaver'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createBrowserFileSaver', () => {
  it('Blob の URL を付けたリンクを押して保存し、リンクを外す。少し後に URL を手放す', async () => {
    const blobs: Blob[] = []
    const revokeObjectURL = vi.fn()
    const clicked: { href: string; download: string }[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.href, download: this.download })
    })
    const saver = createBrowserFileSaver({
      document,
      createObjectURL: (blob) => {
        blobs.push(blob)
        return 'blob:p2pdice/1'
      },
      revokeObjectURL,
    })

    const saved = await saver.save({ name: 'history.csv', type: 'text/csv', content: '\uFEFFa,b' })

    expect(saved).toBe(true)
    expect(clicked).toEqual([{ href: 'blob:p2pdice/1', download: 'history.csv' }])
    expect(document.querySelector('a[download]')).toBeNull()
    expect(await blobs[0]!.text()).toBe('\uFEFFa,b')
    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:p2pdice/1')
    click.mockRestore()
  })

  it('保存できなければ false を返す（投げない）', async () => {
    const saver = createBrowserFileSaver({
      document,
      createObjectURL: () => {
        throw new Error('blocked')
      },
      revokeObjectURL: vi.fn(),
    })

    expect(await saver.save({ name: 'a.csv', type: 'text/csv', content: '' })).toBe(false)
  })
})
