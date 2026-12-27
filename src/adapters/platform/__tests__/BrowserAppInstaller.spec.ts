import { describe, expect, it, vi } from 'vitest'
import { BrowserAppInstaller, type InstallSource } from '../BrowserAppInstaller'

const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const IPAD_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'

/** `window` の代わり。 */
class FakeWindow extends EventTarget implements InstallSource {
  readonly navigator: { userAgent: string; maxTouchPoints: number; standalone?: boolean }
  standaloneDisplay = false

  constructor(userAgent: string, maxTouchPoints = 0) {
    super()
    this.navigator = { userAgent, maxTouchPoints }
  }

  matchMedia(query: string) {
    return { matches: query === '(display-mode: standalone)' && this.standaloneDisplay }
  }

  /** ブラウザが、インストールできるようになったと知らせる。 */
  offerInstall(outcome: 'accepted' | 'dismissed') {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: vi.fn(async () => {}),
      userChoice: Promise.resolve({ outcome }),
    })
    this.dispatchEvent(event)

    return event
  }
}

describe('BrowserAppInstaller', () => {
  it('インストールできるようになったら、ブラウザの案内を止めてアイコンから出せるようにする', async () => {
    const window = new FakeWindow(ANDROID_CHROME)
    const installer = new BrowserAppInstaller(window)
    const listener = vi.fn()
    installer.subscribe(listener)
    expect(installer.guide).toBe('none')

    const event = window.offerInstall('accepted')

    expect(event.defaultPrevented).toBe(true)
    expect(installer.guide).toBe('prompt')
    expect(listener).toHaveBeenCalled()
    expect(await installer.prompt()).toBe(true)
    expect(event.prompt).toHaveBeenCalled()
    // 1つの知らせで出せるのは1回だけ
    expect(installer.guide).toBe('none')
  })

  it('インストールの画面で断られたら false を返す。インストールしたら案内しない', async () => {
    const window = new FakeWindow(ANDROID_CHROME)
    const installer = new BrowserAppInstaller(window)

    window.offerInstall('dismissed')
    expect(await installer.prompt()).toBe(false)

    window.offerInstall('accepted')
    window.dispatchEvent(new Event('appinstalled'))
    expect(installer.guide).toBe('none')
  })

  it('iOS（iPadOS を含む）では、手順を案内する', () => {
    expect(new BrowserAppInstaller(new FakeWindow(IPHONE_SAFARI)).guide).toBe('ios')
    expect(new BrowserAppInstaller(new FakeWindow(IPAD_SAFARI, 5)).guide).toBe('ios')
    // タッチのない Mac の Safari は iOS ではない
    expect(new BrowserAppInstaller(new FakeWindow(IPAD_SAFARI, 0)).guide).toBe('none')
  })

  it('ホーム画面から開いているときは、案内しない', () => {
    const android = new FakeWindow(ANDROID_CHROME)
    android.standaloneDisplay = true
    const iphone = new FakeWindow(IPHONE_SAFARI)
    iphone.navigator.standalone = true

    expect(new BrowserAppInstaller(android).guide).toBe('none')
    expect(new BrowserAppInstaller(iphone).guide).toBe('none')
  })
})
