import { describe, expect, it, vi } from 'vitest'
import {
  BrowserWakeLock,
  type VisibilitySource,
  type WakeLockApi,
  type WakeLockSentinelLike,
} from '../BrowserWakeLock'

/** ブラウザが解いたことにできる、止めている印。 */
class FakeSentinel extends EventTarget implements WakeLockSentinelLike {
  released = false
  readonly release = vi.fn(async () => {
    this.released = true
  })

  /** ブラウザが解いた（タブが隠れたなど）。 */
  releasedByBrowser(): void {
    this.released = true
    this.dispatchEvent(new Event('release'))
  }
}

/** タブの見え方を手で変えられる `document`。 */
class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible'

  show(state: DocumentVisibilityState): void {
    this.visibilityState = state
    this.dispatchEvent(new Event('visibilitychange'))
  }
}

function setup(params: { request?: WakeLockApi['request'] } = {}) {
  const sentinels: FakeSentinel[] = []
  const api: WakeLockApi = {
    request: vi.fn(
      params.request ??
        (async () => {
          const sentinel = new FakeSentinel()
          sentinels.push(sentinel)
          return sentinel
        }),
    ),
  }
  const document = new FakeDocument()
  const diagnostics: string[] = []
  const wakeLock = new BrowserWakeLock({
    api,
    document: document as unknown as VisibilitySource,
    diagnostic: (message) => diagnostics.push(message),
  })

  return { api, document, sentinels, diagnostics, wakeLock }
}

describe('BrowserWakeLock', () => {
  it('止めたい間だけ止め、止めなくてよくなったら解く', async () => {
    const { api, sentinels, wakeLock } = setup()

    wakeLock.setActive(true)
    await vi.waitFor(() => expect(sentinels).toHaveLength(1))
    wakeLock.setActive(true)
    expect(api.request).toHaveBeenCalledTimes(1)

    wakeLock.setActive(false)
    expect(sentinels[0]!.release).toHaveBeenCalled()
  })

  it('タブを隠してブラウザが解いたら、タブに戻ったときにかけ直す', async () => {
    const { document, sentinels, wakeLock } = setup()
    wakeLock.setActive(true)
    await vi.waitFor(() => expect(sentinels).toHaveLength(1))

    document.show('hidden')
    sentinels[0]!.releasedByBrowser()
    document.show('visible')

    await vi.waitFor(() => expect(sentinels).toHaveLength(2))
  })

  it('止めなくてよい間は、タブに戻ってもかけない', async () => {
    const { api, document, wakeLock } = setup()
    wakeLock.setActive(false)

    document.show('hidden')
    document.show('visible')
    await Promise.resolve()

    expect(api.request).not.toHaveBeenCalled()
  })

  it('タブが見えていなければ、見えるまで待つ', async () => {
    const { api, document, sentinels, wakeLock } = setup()
    document.show('hidden')

    wakeLock.setActive(true)
    expect(api.request).not.toHaveBeenCalled()

    document.show('visible')
    await vi.waitFor(() => expect(sentinels).toHaveLength(1))
  })

  it('かけている途中で止めなくてよくなったら、かけ終わったらすぐ解く', async () => {
    const { sentinels, wakeLock } = setup()

    wakeLock.setActive(true)
    wakeLock.setActive(false)

    await vi.waitFor(() => expect(sentinels[0]?.release).toHaveBeenCalled())
  })

  it('断られたら（電池が少ないなど）、診断に出すだけにする', async () => {
    const { diagnostics, wakeLock } = setup({
      request: () => Promise.reject(new DOMException('low battery', 'NotAllowedError')),
    })

    wakeLock.setActive(true)

    await vi.waitFor(() =>
      expect(diagnostics).toEqual([expect.stringContaining('NotAllowedError')]),
    )
  })

  it('API がない環境では、何もしない', () => {
    const document = new FakeDocument()
    const wakeLock = new BrowserWakeLock({
      api: undefined,
      document: document as unknown as VisibilitySource,
    })

    expect(() => {
      wakeLock.setActive(true)
      document.show('visible')
      wakeLock.setActive(false)
    }).not.toThrow()
  })
})
