import type { StagePlayRequest, StagePlayer, StageSurface } from '../../application/ports/Stage'
import type { RenderQuality } from '../../application/ports/Storage'
import type { DieFace } from '../../domain/shared/DieFace'

/**
 * 描画の部品を後から読み込む演出。three.js は大きいので、最初の表示を遅らせないよう、
 * キャンバスがつながったときに読み込みを始める。
 *
 * 読み込むまで（と、読み込みに失敗したとき）は、代わりの演出（`HeadlessStagePlayer`）で再生する。
 * それまでに渡されたキャンバス・大きさ・置いておくダイス・品質は覚えておき、読み込んだら渡す。
 */
export class LazyStagePlayer implements StagePlayer, StageSurface {
  private readonly load: () => Promise<StagePlayer & StageSurface>
  private readonly fallback: StagePlayer
  private readonly diagnostic: (message: string) => void
  private loaded: (StagePlayer & StageSurface) | null = null
  private loading: Promise<void> | null = null
  private canvas: HTMLCanvasElement | null = null
  private size: { width: number; height: number } | null = null
  private dice: { count: number; faces: readonly DieFace[] | null } | null = null
  private quality: RenderQuality | null = null

  constructor(params: {
    load: () => Promise<StagePlayer & StageSurface>
    fallback: StagePlayer
    diagnostic?: (message: string) => void
  }) {
    this.load = params.load
    this.fallback = params.fallback
    this.diagnostic = params.diagnostic ?? (() => {})
  }

  /** 読み込みを始める（キャンバスをつないだときに自動で始まる）。終わったら解決する。失敗しても投げない。 */
  preload(): Promise<void> {
    this.loading ??= this.load().then(
      (player) => {
        this.loaded = player
        if (this.quality !== null) {
          player.setQuality(this.quality)
        }
        if (this.size !== null) {
          player.resize(this.size.width, this.size.height)
        }
        if (this.dice !== null) {
          player.showDice(this.dice.count, this.dice.faces)
        }
        if (this.canvas !== null) {
          player.attach(this.canvas)
        }
      },
      (error: unknown) => {
        this.diagnostic(`3D の描画を読み込めなかった（演出なしで続ける）: ${String(error)}`)
      },
    )

    return this.loading
  }

  play(request: StagePlayRequest): Promise<void> {
    return (this.loaded ?? this.fallback).play(request)
  }

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas
    this.loaded?.attach(canvas)
    void this.preload()
  }

  detach(): void {
    this.canvas = null
    this.loaded?.detach()
  }

  resize(width: number, height: number): void {
    this.size = { width, height }
    this.loaded?.resize(width, height)
  }

  orbit(deltaX: number, deltaY: number): void {
    this.loaded?.orbit(deltaX, deltaY)
  }

  showDice(count: number, faces: readonly DieFace[] | null): void {
    this.dice = { count, faces }
    this.loaded?.showDice(count, faces)
  }

  setQuality(quality: RenderQuality): void {
    this.quality = quality
    this.loaded?.setQuality(quality)
  }
}
