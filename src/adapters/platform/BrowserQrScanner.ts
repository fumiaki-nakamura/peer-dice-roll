import type { QrScanner } from '../../application/ports/Platform'

/** 使う qr-scanner の部分（テストでは偽物に差し替える）。 */
export type QrScannerEngine = {
  start(): Promise<void>
  stop(): void
  destroy(): void
}

export type CreateQrScannerEngine = (
  video: HTMLVideoElement,
  onDecode: (text: string) => void,
) => Promise<QrScannerEngine>

/** qr-scanner を後から読み込んで作る（QR を読むときだけ要るので、最初の表示を遅らせない）。 */
const createQrScannerEngine: CreateQrScannerEngine = async (video, onDecode) => {
  const { default: QrScannerLibrary } = await import('qr-scanner')

  return new QrScannerLibrary(video, (result) => onDecode(result.data), {
    // 読めなかったフレームは無視して読み続ける
    onDecodeError: () => {},
    // 背面カメラを優先し、1秒に5回まで読む（旧実装と同じ）
    preferredCamera: 'environment',
    maxScansPerSecond: 5,
    highlightScanRegion: true,
    returnDetailedScanResult: true,
  })
}

/**
 * ブラウザのカメラで QR コードを読む（07 の `QrScanner`。旧実装と同じく qr-scanner を使う）。
 * iOS の Safari には標準の読み取り機能（`BarcodeDetector`）がないため、JS のライブラリを使う（07 の 4.4）。
 */
export function createBrowserQrScanner(params: {
  /** `navigator.mediaDevices`。安全なコンテキスト（HTTPS）でなければない。 */
  mediaDevices: Pick<MediaDevices, 'getUserMedia'> | undefined
  createEngine?: CreateQrScannerEngine
}): QrScanner {
  const createEngine = params.createEngine ?? createQrScannerEngine

  return {
    available: typeof params.mediaDevices?.getUserMedia === 'function',
    async scan(video, { accept, signal }) {
      if (signal.aborted) {
        return null
      }

      let settle: (text: string | null) => void = () => {}
      const result = new Promise<string | null>((resolve) => {
        settle = resolve
      })
      const engine = await createEngine(video, (text) => {
        if (accept(text)) {
          settle(text)
        }
      })
      const onAbort = () => settle(null)
      signal.addEventListener('abort', onAbort, { once: true })
      try {
        if (signal.aborted) {
          return null
        }
        await engine.start()

        return await result
      } finally {
        signal.removeEventListener('abort', onAbort)
        engine.stop()
        engine.destroy()
      }
    },
  }
}
