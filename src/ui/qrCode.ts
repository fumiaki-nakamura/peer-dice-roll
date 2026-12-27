/**
 * 文字列（招待リンク）を QR コードの画像（SVG の data URL）にする（UC-04）。
 * QR のライブラリは、ホストが招待を出すときにだけ要るので、最初の表示を遅らせないよう後から読み込む。
 * SVG にするので、拡大しても粗くならず、canvas も要らない。
 */
export async function qrCodeDataUrl(text: string): Promise<string> {
  const { toString } = await import('qrcode')
  const svg = await toString(text, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 })

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
