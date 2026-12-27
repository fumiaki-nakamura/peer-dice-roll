import type { WakeLock } from '../../application/ports/Platform'

/** 使う Screen Wake Lock API の部分（`navigator.wakeLock`）。古い iOS などにはない。 */
export type WakeLockApi = {
  request(type: 'screen'): Promise<WakeLockSentinelLike>
}

export type WakeLockSentinelLike = {
  readonly released: boolean
  release(): Promise<void>
  addEventListener(type: 'release', listener: () => void): void
}

/** タブが見えているかを知る部分（`document`）。 */
export type VisibilitySource = Pick<
  Document,
  'visibilityState' | 'addEventListener' | 'removeEventListener'
>

/**
 * ブラウザの Screen Wake Lock で、画面のスリープを止める（07 の `WakeLock`。旧実装と同じ考え方）。
 *
 * - タブを隠すとブラウザが解くので、止めたい間は、タブに戻ったときにかけ直す（04 の 1）
 * - 対応していない・断られた（電池が少ない、タブが見えていないなど）ときは、診断に出すだけにする
 */
export class BrowserWakeLock implements WakeLock {
  private readonly api: WakeLockApi | undefined
  private readonly document: VisibilitySource
  private readonly diagnostic: (message: string) => void
  private wanted = false
  private sentinel: WakeLockSentinelLike | null = null
  private requesting = false

  constructor(params: {
    api: WakeLockApi | undefined
    document: VisibilitySource
    diagnostic?: (message: string) => void
  }) {
    this.api = params.api
    this.document = params.document
    this.diagnostic = params.diagnostic ?? (() => {})
    this.document.addEventListener('visibilitychange', this.onVisibilityChange)
  }

  setActive(active: boolean): void {
    this.wanted = active
    if (active) {
      void this.acquire()
    } else {
      this.releaseHeld()
    }
  }

  /** タブの見え方を追うのをやめ、止めているなら解く。 */
  dispose(): void {
    this.document.removeEventListener('visibilitychange', this.onVisibilityChange)
    this.wanted = false
    this.releaseHeld()
  }

  private readonly onVisibilityChange = (): void => {
    if (this.wanted && this.document.visibilityState === 'visible') {
      void this.acquire()
    }
  }

  private async acquire(): Promise<void> {
    const held = this.sentinel !== null && !this.sentinel.released
    if (
      this.api === undefined ||
      held ||
      this.requesting ||
      this.document.visibilityState !== 'visible'
    ) {
      return
    }

    this.requesting = true
    try {
      const sentinel = await this.api.request('screen')
      if (!this.wanted) {
        // 待っている間に、止めなくてよくなった
        void sentinel.release().catch(() => {})
        return
      }
      this.sentinel = sentinel
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null
        }
      })
    } catch (error) {
      this.diagnostic(`画面のスリープを止められなかった: ${String(error)}`)
    } finally {
      this.requesting = false
    }
  }

  private releaseHeld(): void {
    const sentinel = this.sentinel
    this.sentinel = null
    void sentinel?.release().catch(() => {})
  }
}
