import type { NetworkStatus } from '../../application/ports/Platform'

/** 使う部分（`window` と `navigator`）。 */
export type NetworkSource = {
  readonly navigator: { readonly onLine: boolean }
  addEventListener(type: 'online' | 'offline', listener: () => void): void
  removeEventListener(type: 'online' | 'offline', listener: () => void): void
}

/**
 * ブラウザから見た、ネットへのつながり（`navigator.onLine` と `online`・`offline` の知らせ）。
 * `true` でも実際にはつながらないことはある（その場合は、つなぐときに「接続失敗」になる）。
 */
export function createBrowserNetworkStatus(source: NetworkSource): NetworkStatus {
  return {
    get online() {
      return source.navigator.onLine
    },
    subscribe(listener) {
      source.addEventListener('online', listener)
      source.addEventListener('offline', listener)

      return () => {
        source.removeEventListener('online', listener)
        source.removeEventListener('offline', listener)
      }
    },
  }
}
