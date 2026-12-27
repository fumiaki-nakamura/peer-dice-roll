import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type RegisterServiceWorker, ServiceWorkerUpdates } from '../ServiceWorkerUpdates'

/** `sessionStorage` の代わり（読み込み直しても残る、という役目だけ）。 */
class MemorySession {
  readonly items = new Map<string, string>()

  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value)
  }
}

function setup(params: { session?: MemorySession; findsUpdate?: boolean } = {}) {
  let options: Parameters<RegisterServiceWorker>[0] = {}
  const update = vi.fn(async (_reloadPage?: boolean) => {})
  const reload = vi.fn()
  const diagnostics: string[] = []
  const session = params.session ?? new MemorySession()
  const registration = {
    update: vi.fn(async () => {
      // 新しい版が見つかれば、入れ終わったところで知らせが来る
      if (params.findsUpdate === true) {
        setTimeout(() => options.onNeedRefresh?.(), 100)
      }
    }),
  } as unknown as ServiceWorkerRegistration
  const updates = new ServiceWorkerUpdates({
    register: (given) => {
      options = given
      given.onRegisteredSW?.('sw.js', registration)
      return update
    },
    reload,
    session,
    prefix: 'p2pdice-test',
    clock: () => Date.now(),
    diagnostic: (message) => diagnostics.push(message),
  })

  return { updates, update, reload, registration, session, diagnostics, options: () => options }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ServiceWorkerUpdates', () => {
  it('新しい版を見つけたら知らせるだけで、自動では切り替えない', () => {
    const { updates, update, options } = setup()
    const listener = vi.fn()
    updates.subscribe(listener)
    expect(updates.available).toBe(false)

    options().onNeedRefresh?.()

    expect(updates.available).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()
  })

  it('押したら、新しい版に切り替えて再読み込みする', async () => {
    const { updates, update } = setup()

    await updates.apply()

    expect(update).toHaveBeenCalledWith(true)
  })

  it('知らせをやめられる。登録に失敗したら診断に出す', () => {
    const { updates, options, diagnostics } = setup()
    const listener = vi.fn()
    const stop = updates.subscribe(listener)

    stop()
    options().onNeedRefresh?.()
    options().onRegisterError?.(new Error('SecurityError'))

    expect(listener).not.toHaveBeenCalled()
    expect(diagnostics).toEqual([expect.stringContaining('SecurityError')])
  })

  describe('版の食い違いで読み込み直す（refresh）', () => {
    it('新しい版を確かめに行き、見つかったら切り替えて読み込み直す', async () => {
      const { updates, update, reload, registration } = setup({ findsUpdate: true })

      const refreshed = updates.refresh()
      await vi.advanceTimersByTimeAsync(100)

      expect(await refreshed).toBe(true)
      expect(registration.update).toHaveBeenCalled()
      expect(update).toHaveBeenCalledWith(true)
      expect(reload).not.toHaveBeenCalled()
    })

    it('新しい版が見つからなければ、しばらく待ってからそのまま読み込み直す', async () => {
      const { updates, update, reload } = setup()

      const refreshed = updates.refresh()
      await vi.advanceTimersByTimeAsync(3000)

      expect(await refreshed).toBe(true)
      expect(update).not.toHaveBeenCalled()
      expect(reload).toHaveBeenCalled()
    })

    it('読み込み直したばかり（1分以内）なら、繰り返さない', async () => {
      const session = new MemorySession()
      const first = setup({ session })
      const refreshed = first.updates.refresh()
      await vi.advanceTimersByTimeAsync(3000)
      await refreshed

      // 読み込み直した後の、新しいページ
      const second = setup({ session })
      expect(await second.updates.refresh()).toBe(false)
      expect(second.reload).not.toHaveBeenCalled()

      vi.advanceTimersByTime(60_000)
      const later = second.updates.refresh()
      await vi.advanceTimersByTimeAsync(3000)
      expect(await later).toBe(true)
    })
  })
})
