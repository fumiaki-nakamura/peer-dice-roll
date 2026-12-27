import type { ClipboardWriter } from '../../application/ports/Platform'

/** ブラウザのクリップボード（`navigator.clipboard`）。HTTPS とボタン操作の中でだけ動く。 */
export const browserClipboard: ClipboardWriter = {
  async writeText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text)

      return true
    } catch {
      return false
    }
  },
}
