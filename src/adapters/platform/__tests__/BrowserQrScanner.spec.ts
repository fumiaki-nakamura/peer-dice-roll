import { describe, expect, it, vi } from 'vitest'
import { type QrScannerEngine, createBrowserQrScanner } from '../BrowserQrScanner'

const video = {} as HTMLVideoElement
const mediaDevices = { getUserMedia: vi.fn() }
const isInvite = (text: string) => text.startsWith('https://')

/** 読み取りを手で起こせる偽のエンジン。 */
function fakeEngine(params: { start?: () => Promise<void> } = {}) {
  let decode: (text: string) => void = () => {}
  const engine = {
    start: vi.fn<QrScannerEngine['start']>(params.start ?? (async () => {})),
    stop: vi.fn<QrScannerEngine['stop']>(),
    destroy: vi.fn<QrScannerEngine['destroy']>(),
  }
  const createEngine = vi.fn(async (_video: HTMLVideoElement, onDecode: (text: string) => void) => {
    decode = onDecode
    return engine
  })

  return { engine, createEngine, decode: (text: string) => decode(text) }
}

describe('createBrowserQrScanner', () => {
  it('カメラを使えない環境（HTTPS でないなど）では、読み取れない', () => {
    expect(createBrowserQrScanner({ mediaDevices: undefined }).available).toBe(false)
    expect(createBrowserQrScanner({ mediaDevices }).available).toBe(true)
  })

  it('受け取る QR を読んだら、その文字列で終え、カメラを止める。ほかの QR は無視する', async () => {
    const { engine, createEngine, decode } = fakeEngine()
    const scanner = createBrowserQrScanner({ mediaDevices, createEngine })

    const scanned = scanner.scan(video, { accept: isInvite, signal: new AbortController().signal })
    await vi.waitFor(() => expect(engine.start).toHaveBeenCalled())
    decode('ほかの QR')
    decode('https://example.github.io/peer-dice-roll/?h=1')

    await expect(scanned).resolves.toBe('https://example.github.io/peer-dice-roll/?h=1')
    expect(engine.stop).toHaveBeenCalled()
    expect(engine.destroy).toHaveBeenCalled()
  })

  it('やめたら null で終え、カメラを止める', async () => {
    const { engine, createEngine } = fakeEngine()
    const scanner = createBrowserQrScanner({ mediaDevices, createEngine })
    const controller = new AbortController()

    const scanned = scanner.scan(video, { accept: isInvite, signal: controller.signal })
    await vi.waitFor(() => expect(engine.start).toHaveBeenCalled())
    controller.abort()

    await expect(scanned).resolves.toBeNull()
    expect(engine.destroy).toHaveBeenCalled()
  })

  it('始める前にやめていたら、カメラを使わない', async () => {
    const { createEngine } = fakeEngine()
    const scanner = createBrowserQrScanner({ mediaDevices, createEngine })
    const controller = new AbortController()
    controller.abort()

    await expect(
      scanner.scan(video, { accept: isInvite, signal: controller.signal }),
    ).resolves.toBeNull()
    expect(createEngine).not.toHaveBeenCalled()
  })

  it('カメラを使えなければ（許可されない・カメラがない）投げ、後片付けをする', async () => {
    const { engine, createEngine } = fakeEngine({
      start: () => Promise.reject(new DOMException('denied', 'NotAllowedError')),
    })
    const scanner = createBrowserQrScanner({ mediaDevices, createEngine })

    await expect(
      scanner.scan(video, { accept: isInvite, signal: new AbortController().signal }),
    ).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(engine.destroy).toHaveBeenCalled()
  })
})
