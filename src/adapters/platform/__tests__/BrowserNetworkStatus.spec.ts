import { describe, expect, it, vi } from 'vitest'
import { createBrowserNetworkStatus } from '../BrowserNetworkStatus'

/** `window` の代わり。つながり方を手で変えられる。 */
class FakeWindow extends EventTarget {
  readonly navigator = { onLine: true }

  go(online: boolean): void {
    this.navigator.onLine = online
    this.dispatchEvent(new Event(online ? 'online' : 'offline'))
  }
}

describe('createBrowserNetworkStatus', () => {
  it('つながり方と、その変化を知らせる。やめたら知らせない', () => {
    const window = new FakeWindow()
    const status = createBrowserNetworkStatus(window)
    const listener = vi.fn()
    const stop = status.subscribe(listener)

    window.go(false)
    expect(status.online).toBe(false)
    window.go(true)
    expect(status.online).toBe(true)
    expect(listener).toHaveBeenCalledTimes(2)

    stop()
    window.go(false)
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
