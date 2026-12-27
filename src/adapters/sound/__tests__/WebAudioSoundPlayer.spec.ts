import { describe, expect, it, vi } from 'vitest'
import { type AudioContextLike, WebAudioSoundPlayer } from '../WebAudioSoundPlayer'
import type { CollisionSound } from '../collisionSound'

/** 音の経路を記録する `AudioContext` の偽物。 */
class FakeAudioContext {
  state: AudioContextState = 'suspended'
  readonly started: { buffer: unknown; playbackRate: number; gain: number; pan: number }[] = []
  readonly destination = {} as AudioDestinationNode
  readonly resume = vi.fn(async () => {
    this.state = 'running'
  })
  readonly suspend = vi.fn(async () => {
    this.state = 'suspended'
  })
  readonly close = vi.fn(async () => {
    this.state = 'closed'
  })

  decodeAudioData(bytes: ArrayBuffer): Promise<AudioBuffer> {
    return Promise.resolve({
      decodedFrom: new TextDecoder().decode(bytes),
    } as unknown as AudioBuffer)
  }

  createBufferSource(): AudioBufferSourceNode {
    const entry = { buffer: null as unknown, playbackRate: 0, gain: 0, pan: 0 }
    const gainNode = { gain: { value: 1 }, connect: (next: unknown) => next }
    const pannerNode = {
      pan: { value: 0 },
      connect: (next: unknown) => {
        entry.gain = gainNode.gain.value
        entry.pan = pannerNode.pan.value
        return next
      },
    }
    this.pending = { gainNode, pannerNode }
    const source = {
      playbackRate: { value: 1 },
      set buffer(value: unknown) {
        entry.buffer = value
      },
      connect: () => gainNode,
      start: () => {
        entry.playbackRate = source.playbackRate.value
        this.started.push(entry)
      },
    }

    return source as unknown as AudioBufferSourceNode
  }

  private pending: { gainNode: unknown; pannerNode: unknown } | null = null

  createGain(): GainNode {
    return this.pending!.gainNode as GainNode
  }

  createStereoPanner(): StereoPannerNode {
    return this.pending!.pannerNode as StereoPannerNode
  }
}

const URLS = { dieToDie: '/die-to-die.bin', dieToTray: '/die-to-tray.bin' }
const SOUND: CollisionSound = { sample: 'dieToTray', gain: 0.5, playbackRate: 1.2, pan: -0.3 }

function setup(
  params: { enabled?: boolean; fetchBytes?: (url: string) => Promise<ArrayBuffer> } = {},
) {
  const contexts: FakeAudioContext[] = []
  const gestures = new EventTarget()
  const diagnostics: string[] = []
  const player = new WebAudioSoundPlayer({
    urls: URLS,
    enabled: params.enabled ?? true,
    createContext: () => {
      const context = new FakeAudioContext()
      contexts.push(context)
      return context as unknown as AudioContextLike
    },
    fetchBytes: params.fetchBytes ?? (async (url) => new TextEncoder().encode(url).buffer),
    gestureTarget: gestures,
    diagnostic: (message) => diagnostics.push(message),
  })
  const gesture = async (type = 'pointerup') => {
    gestures.dispatchEvent(new Event(type))
    await vi.waitFor(() => expect(contexts[0]?.state).toBe('running'))
  }

  return { player, contexts, gestures, gesture, diagnostics }
}

describe('WebAudioSoundPlayer', () => {
  it('利用者が操作するまでは、音の準備をせず鳴らさない', () => {
    const { player, contexts } = setup()

    player.play(SOUND)

    expect(contexts).toHaveLength(0)
  })

  it('最初の操作で準備し、素材を読み込んでから、音量・音程・定位を付けて鳴らす', async () => {
    const { player, contexts, gesture } = setup()

    await gesture()
    await vi.waitFor(() => {
      player.play(SOUND)
      expect(contexts[0]!.started).toHaveLength(1)
    })

    expect(contexts[0]!.started[0]).toEqual({
      buffer: { decodedFrom: URLS.dieToTray },
      playbackRate: 1.2,
      gain: 0.5,
      pan: -0.3,
    })
  })

  it('OFF なら操作しても準備せず、ON にしたら（ボタンを押した操作の中で）準備する', async () => {
    const { player, contexts, gestures } = setup({ enabled: false })

    gestures.dispatchEvent(new Event('pointerdown'))
    expect(contexts).toHaveLength(0)

    player.setEnabled(true)
    await vi.waitFor(() => expect(contexts[0]?.state).toBe('running'))
  })

  it('OFF にしたら止めて鳴らさない。止められていたら、次の操作で再開する', async () => {
    const { player, contexts, gesture } = setup()
    await gesture('keydown')
    const context = contexts[0]!

    player.setEnabled(false)
    await vi.waitFor(() => expect(context.state).toBe('suspended'))
    player.play(SOUND)
    expect(context.started).toHaveLength(0)

    player.setEnabled(true)
    await vi.waitFor(() => expect(context.state).toBe('running'))
    // タブが裏に回るなどで止められたら、操作で再開する
    context.state = 'suspended'
    await gesture()
    expect(contexts).toHaveLength(1)
  })

  it('素材を読み込めなければ、その音だけ鳴らさない', async () => {
    const { player, contexts, gesture, diagnostics } = setup({
      fetchBytes: async (url) => {
        if (url === URLS.dieToTray) {
          throw new Error('404')
        }
        return new TextEncoder().encode(url).buffer
      },
    })

    await gesture()
    await vi.waitFor(() => expect(diagnostics).toEqual([expect.stringContaining('dieToTray')]))
    player.play(SOUND)
    player.play({ ...SOUND, sample: 'dieToDie' })

    expect(contexts[0]!.started.map((entry) => entry.buffer)).toEqual([
      { decodedFrom: URLS.dieToDie },
    ])
  })

  it('外したら、操作を拾うのをやめて閉じる', async () => {
    const { player, contexts, gestures, gesture } = setup()
    await gesture()

    player.dispose()
    gestures.dispatchEvent(new Event('pointerup'))

    expect(contexts[0]!.close).toHaveBeenCalled()
    expect(contexts).toHaveLength(1)
  })
})
