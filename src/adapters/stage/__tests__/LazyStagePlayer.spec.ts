import { describe, expect, it, vi } from 'vitest'
import { DieFace } from '../../../domain/shared/DieFace'
import type { StagePlayRequest, StagePlayer, StageSurface } from '../../../application/ports/Stage'
import { LazyStagePlayer } from '../LazyStagePlayer'

function fakePlayer() {
  return {
    play: vi.fn<StagePlayer['play']>(async () => {}),
    attach: vi.fn<StageSurface['attach']>(),
    detach: vi.fn<StageSurface['detach']>(),
    resize: vi.fn<StageSurface['resize']>(),
    orbit: vi.fn<StageSurface['orbit']>(),
    showDice: vi.fn<StageSurface['showDice']>(),
    setQuality: vi.fn<StageSurface['setQuality']>(),
  }
}

const request = {} as StagePlayRequest
const canvas = {} as HTMLCanvasElement

describe('LazyStagePlayer', () => {
  it('読み込むまでは代わりの演出で再生し、読み込んだら本物で再生する', async () => {
    const real = fakePlayer()
    const fallback = { play: vi.fn(async () => {}) }
    const lazy = new LazyStagePlayer({ load: async () => real, fallback })

    await lazy.play(request)
    expect(fallback.play).toHaveBeenCalledWith(request)

    await lazy.preload()
    await lazy.play(request)
    expect(real.play).toHaveBeenCalledWith(request)
  })

  it('キャンバスをつなぐと読み込みを始め、それまでに渡されたもの（大きさ・ダイスの数・品質）を読み込んだ後に渡す', async () => {
    const real = fakePlayer()
    const load = vi.fn(async () => real)
    const lazy = new LazyStagePlayer({ load, fallback: { play: async () => {} } })

    lazy.resize(320, 240)
    const faces = [1, 2, 3].map((face) => DieFace.of(face))
    lazy.showDice(3, faces)
    lazy.setQuality('low')
    lazy.attach(canvas)
    lazy.attach(canvas)
    await lazy.preload()

    expect(load).toHaveBeenCalledTimes(1)
    expect(real.resize).toHaveBeenCalledWith(320, 240)
    expect(real.showDice).toHaveBeenCalledWith(3, faces)
    expect(real.setQuality).toHaveBeenCalledWith('low')
    expect(real.attach).toHaveBeenCalledWith(canvas)

    lazy.orbit(5, 6)
    lazy.setQuality('high')
    lazy.detach()
    expect(real.orbit).toHaveBeenCalledWith(5, 6)
    expect(real.setQuality).toHaveBeenLastCalledWith('high')
    expect(real.detach).toHaveBeenCalled()
  })

  it('読み込む前に外されたら、読み込んだ後もつながない', async () => {
    const real = fakePlayer()
    const lazy = new LazyStagePlayer({ load: async () => real, fallback: { play: async () => {} } })

    lazy.attach(canvas)
    lazy.detach()
    await lazy.preload()

    expect(real.attach).not.toHaveBeenCalled()
  })

  it('読み込めなければ、代わりの演出のまま続ける', async () => {
    const fallback = { play: vi.fn(async () => {}) }
    const messages: string[] = []
    const lazy = new LazyStagePlayer({
      load: () => Promise.reject(new Error('オフライン')),
      fallback,
      diagnostic: (message) => messages.push(message),
    })

    lazy.attach(canvas)
    await lazy.preload()
    await lazy.play(request)

    expect(fallback.play).toHaveBeenCalled()
    expect(messages).toEqual([expect.stringContaining('オフライン')])
  })
})
