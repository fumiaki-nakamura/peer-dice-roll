import type { AppUpdates } from '../../application/ports/Platform'

/** Service Worker を登録する関数（`virtual:pwa-register` の `registerSW`）。返り値で新しい版に切り替える。 */
export type RegisterServiceWorker = (options: {
  onNeedRefresh?: () => void
  onRegisteredSW?: (url: string, registration: ServiceWorkerRegistration | undefined) => void
  onRegisterError?: (error: unknown) => void
}) => (reloadPage?: boolean) => Promise<void>

/** 使う Web Storage の部分（`sessionStorage`）。 */
type SessionStore = Pick<Storage, 'getItem' | 'setItem'>

/** 新しい版を確かめに行ってから、見つからないとみなすまで待つ時間。 */
const CHECK_TIMEOUT_MS = 3_000
/** この時間のうちに読み込み直したばかりなら、もう読み込み直さない（同じ食い違いで繰り返さないため）。 */
const REFRESH_GUARD_MS = 60_000

/**
 * Service Worker（vite-plugin-pwa）による更新（07 の 4.5）。
 * 新しい版を見つけても自動では切り替えず、知らせるだけにする。利用者が押したら切り替えて再読み込みする。
 * 押さなくても、アプリを開き直したときに新しい版になる。
 */
export class ServiceWorkerUpdates implements AppUpdates {
  private readonly update: (reloadPage?: boolean) => Promise<void>
  private readonly reload: () => void
  private readonly session: SessionStore | null
  private readonly guardKey: string
  private readonly clock: () => number
  private readonly diagnostic: (message: string) => void
  private readonly listeners = new Set<() => void>()
  private registration: ServiceWorkerRegistration | null = null
  private waiting = false

  constructor(params: {
    register: RegisterServiceWorker
    /** そのまま読み込み直す（`location.reload()`）。 */
    reload: () => void
    /** 読み込み直した時刻を、読み込み直した後まで覚えておく場所。使えなければ `null`。 */
    session: SessionStore | null
    /** 保存の接頭辞（07 の 4.2）。 */
    prefix: string
    clock?: () => number
    diagnostic?: (message: string) => void
  }) {
    this.reload = params.reload
    this.session = params.session
    this.guardKey = `${params.prefix}:refreshedAt`
    this.clock = params.clock ?? (() => Date.now())
    this.diagnostic = params.diagnostic ?? (() => {})
    this.update = params.register({
      onNeedRefresh: () => {
        this.waiting = true
        for (const listener of this.listeners) {
          listener()
        }
      },
      onRegisteredSW: (_url, registration) => {
        this.registration = registration ?? null
      },
      onRegisterError: (error) =>
        this.diagnostic(`Service Worker を登録できなかった: ${String(error)}`),
    })
  }

  get available(): boolean {
    return this.waiting
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)

    return () => {
      this.listeners.delete(listener)
    }
  }

  apply(): Promise<void> {
    return this.update(true)
  }

  async refresh(): Promise<boolean> {
    const now = this.clock()
    if (now - this.lastRefreshedAt() < REFRESH_GUARD_MS) {
      return false
    }
    this.remember(now)

    if (!this.waiting) {
      await this.checkForUpdate()
    }
    if (this.waiting) {
      await this.update(true)
    } else {
      this.reload()
    }

    return true
  }

  /** 新しい版を確かめに行き、見つかる（`onNeedRefresh`）か、しばらく待つまで待つ。 */
  private async checkForUpdate(): Promise<void> {
    const found = new Promise<void>((resolve) => {
      const stop = this.subscribe(() => {
        stop()
        resolve()
      })
      setTimeout(() => {
        stop()
        resolve()
      }, CHECK_TIMEOUT_MS)
    })
    try {
      await this.registration?.update()
    } catch (error) {
      this.diagnostic(`新しい版を確かめられなかった: ${String(error)}`)
      return
    }
    await found
  }

  private lastRefreshedAt(): number {
    try {
      return Number(this.session?.getItem(this.guardKey) ?? Number.NEGATIVE_INFINITY)
    } catch {
      return Number.NEGATIVE_INFINITY
    }
  }

  private remember(now: number): void {
    try {
      this.session?.setItem(this.guardKey, String(now))
    } catch {
      // 覚えておけなくても、読み込み直す
    }
  }
}
