import type { FileSaver } from '../../application/ports/Platform'

/** 使う部分（`document` と `URL`）。テストでは偽物を渡す。 */
export type DownloadSource = {
  readonly document: Pick<Document, 'createElement' | 'body'>
  readonly createObjectURL: (blob: Blob) => string
  readonly revokeObjectURL: (url: string) => void
}

/** 保存が始まってから、Blob の URL を手放すまでの時間（すぐに手放すと保存できないブラウザがある）。 */
const REVOKE_DELAY_MS = 10_000

/**
 * `Blob` と `<a download>` で端末に保存する（07 の `FileSaver`）。アプリ化したときは MAUI 側の保存に差し替える（07 の 4.8）。
 * iOS の Safari では、保存の前にプレビューが開くことがある（05。実機で確かめる）。
 */
export function createBrowserFileSaver(source: DownloadSource): FileSaver {
  return {
    async save(file) {
      try {
        const url = source.createObjectURL(new Blob([file.content], { type: file.type }))
        const link = source.document.createElement('a')
        link.href = url
        link.download = file.name
        link.rel = 'noopener'
        source.document.body.append(link)
        link.click()
        link.remove()
        setTimeout(() => source.revokeObjectURL(url), REVOKE_DELAY_MS)

        return true
      } catch {
        return false
      }
    },
  }
}
