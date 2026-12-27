import type { ShareResult, ShareSheet } from '../../application/ports/Platform'

/** 使う Web Share API の部分（`navigator`）。対応していないブラウザにはない。 */
export type WebShareApi = {
  share?: (data: ShareData) => Promise<void>
  canShare?: (data: ShareData) => boolean
}

/**
 * Web Share で共有する（07 の `ShareSheet`）。
 * 旧実装は `canShare()` を引数なしで呼んでいたためボタンが出ず、`share()` の失敗も拾っていなかった。
 */
export function createBrowserShareSheet(api: WebShareApi): ShareSheet {
  const share = api.share?.bind(api)

  return {
    available: share !== undefined,
    async share(content): Promise<ShareResult> {
      const data: ShareData = { title: content.title, url: content.url }
      if (share === undefined || api.canShare?.(data) === false) {
        return 'failed'
      }
      try {
        await share(data)

        return 'shared'
      } catch (error) {
        // 利用者が共有の画面を閉じた
        return error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'failed'
      }
    },
  }
}
