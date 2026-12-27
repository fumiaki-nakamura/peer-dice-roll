import type { StageSound } from '../../application/ports/Stage'
import type { CollisionSample, CollisionSound, SoundPlayer } from './collisionSound'
import { toggleSamplePacking } from './packedSample'

/** 使う `AudioContext` の機能（テストでは偽物に差し替える）。 */
export type AudioContextLike = Pick<
  AudioContext,
  | 'state'
  | 'resume'
  | 'suspend'
  | 'close'
  | 'decodeAudioData'
  | 'createBufferSource'
  | 'createGain'
  | 'createStereoPanner'
  | 'destination'
>

/** 自動再生の制限を解ける、利用者の操作（ブラウザがユーザーの操作とみなすもの）。 */
const GESTURE_EVENTS = ['pointerdown', 'pointerup', 'keydown'] as const

/**
 * WebAudio で衝突音を鳴らす（07 の `SoundPlayer`。旧実装の `SoundManager` から移植）。
 *
 * - ブラウザは、利用者が操作するまで音を出させない。最初の操作で `AudioContext` を作り、素材を読み込む
 * - 操作のたびに、止まっていれば再開する（タブが裏に回った後に、止められていることがあるため）
 * - 効果音が OFF のとき・まだ鳴らせないとき・素材を読み込めていないときは、鳴らさない（エラーにしない）
 */
export class WebAudioSoundPlayer implements SoundPlayer, StageSound {
  private readonly urls: Readonly<Record<CollisionSample, string>>
  private readonly createContext: () => AudioContextLike
  private readonly fetchBytes: (url: string) => Promise<ArrayBuffer>
  private readonly gestureTarget: EventTarget
  private readonly diagnostic: (message: string) => void
  private enabled: boolean
  private context: AudioContextLike | null = null
  private readonly buffers = new Map<CollisionSample, AudioBuffer>()

  constructor(params: {
    urls: Readonly<Record<CollisionSample, string>>
    /** 効果音を鳴らすか（端末設定の `soundEnabled`）。 */
    enabled: boolean
    createContext?: () => AudioContextLike
    fetchBytes?: (url: string) => Promise<ArrayBuffer>
    /** 利用者の操作を拾う場所。 */
    gestureTarget?: EventTarget
    diagnostic?: (message: string) => void
  }) {
    this.urls = params.urls
    this.enabled = params.enabled
    this.createContext = params.createContext ?? (() => new AudioContext())
    this.fetchBytes =
      params.fetchBytes ??
      (async (url) => {
        const response = await fetch(url)
        if (!response.ok) {
          throw new Error(`${response.status} ${url}`)
        }
        return toggleSamplePacking(await response.arrayBuffer())
      })
    this.gestureTarget = params.gestureTarget ?? document
    this.diagnostic = params.diagnostic ?? (() => {})
    for (const type of GESTURE_EVENTS) {
      this.gestureTarget.addEventListener(type, this.onGesture, { capture: true, passive: true })
    }
  }

  /** 効果音の ON/OFF を切り替える（ボタンを押したときに呼ぶので、そのまま鳴らせるようにする）。 */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) {
      this.wake()
    } else if (this.context?.state === 'running') {
      void this.context.suspend().catch(() => {})
    }
  }

  play(sound: CollisionSound): void {
    const context = this.context
    const buffer = this.buffers.get(sound.sample)
    if (!this.enabled || context === null || context.state !== 'running' || buffer === undefined) {
      return
    }

    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = sound.playbackRate
    const gain = context.createGain()
    gain.gain.value = sound.gain
    const panner = context.createStereoPanner()
    panner.pan.value = sound.pan
    source.connect(gain).connect(panner).connect(context.destination)
    source.start()
  }

  /** 操作を拾うのをやめ、`AudioContext` を閉じる。 */
  dispose(): void {
    for (const type of GESTURE_EVENTS) {
      this.gestureTarget.removeEventListener(type, this.onGesture, { capture: true })
    }
    void this.context?.close().catch(() => {})
    this.context = null
  }

  private readonly onGesture = (): void => {
    if (this.enabled) {
      this.wake()
    }
  }

  /** 利用者の操作の中で呼ぶ。`AudioContext` を作って（初回は素材も読み込む）、止まっていれば再開する。 */
  private wake(): void {
    if (this.context === null) {
      try {
        this.context = this.createContext()
      } catch (error) {
        this.diagnostic(`効果音を使えない: ${String(error)}`)
        return
      }
      void this.load(this.context)
    }
    if (this.context.state !== 'running') {
      void this.context.resume().catch((error: unknown) => {
        this.diagnostic(`効果音を再開できなかった: ${String(error)}`)
      })
    }
  }

  private async load(context: AudioContextLike): Promise<void> {
    const samples = Object.entries(this.urls) as [CollisionSample, string][]
    await Promise.all(
      samples.map(async ([sample, url]) => {
        try {
          this.buffers.set(sample, await context.decodeAudioData(await this.fetchBytes(url)))
        } catch (error) {
          this.diagnostic(`効果音の素材を読み込めなかった（${sample}）: ${String(error)}`)
        }
      }),
    )
  }
}
