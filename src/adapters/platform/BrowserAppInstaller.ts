import type { AppInstaller, InstallGuide } from '../../application/ports/Platform'

/** Chrome などが出す `beforeinstallprompt` の知らせ（標準の型にはない）。 */
type InstallPromptEvent = Event & {
  prompt(): Promise<void>
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>
}

/** 使う部分（`window`）。 */
export type InstallSource = {
  readonly navigator: {
    readonly userAgent: string
    readonly maxTouchPoints: number
    /** iOS の Safari で、ホーム画面から開いているか。 */
    readonly standalone?: boolean
  }
  matchMedia(query: string): { readonly matches: boolean }
  addEventListener(
    type: 'beforeinstallprompt' | 'appinstalled',
    listener: (event: Event) => void,
  ): void
}

/**
 * ブラウザでのホーム画面への追加（07 の 4.5）。
 *
 * - Chrome などは、インストールできるようになると `beforeinstallprompt` を出す。それを取っておき、アイコンを押したら出す
 * - iOS（どのブラウザも中身は Safari）にはその仕組みがないので、手順を案内する
 * - ホーム画面から開いているときは、案内しない
 */
export class BrowserAppInstaller implements AppInstaller {
  private readonly listeners = new Set<() => void>()
  private deferred: InstallPromptEvent | null = null
  private installed: boolean
  private readonly ios: boolean

  constructor(source: InstallSource) {
    this.installed =
      source.matchMedia('(display-mode: standalone)').matches ||
      source.navigator.standalone === true
    this.ios = isIos(source.navigator)
    source.addEventListener('beforeinstallprompt', (event) => {
      // ブラウザが自分で出す案内は止め、アイコンを押したときに出す
      event.preventDefault()
      this.deferred = event as InstallPromptEvent
      this.notify()
    })
    source.addEventListener('appinstalled', () => {
      this.installed = true
      this.deferred = null
      this.notify()
    })
  }

  get guide(): InstallGuide {
    if (this.installed) {
      return 'none'
    }
    if (this.deferred !== null) {
      return 'prompt'
    }

    return this.ios ? 'ios' : 'none'
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)

    return () => {
      this.listeners.delete(listener)
    }
  }

  async prompt(): Promise<boolean> {
    const deferred = this.deferred
    if (deferred === null) {
      return false
    }
    // 1つの知らせで出せるのは1回だけ
    this.deferred = null
    this.notify()
    await deferred.prompt()
    const { outcome } = await deferred.userChoice

    return outcome === 'accepted'
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

/** iOS か（iPadOS の Safari は Mac と名乗るので、タッチの点の数で見分ける）。 */
function isIos(navigator: InstallSource['navigator']): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  )
}
