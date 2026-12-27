import { type Camera, type Scene, WebGLRenderer } from 'three'
import type { StagePlayRequest, StagePlayer, StageSurface } from '../../../application/ports/Stage'
import type { DieFace } from '../../../domain/shared/DieFace'
import type { TrajectoryCollision } from '../../../application/ports/Trajectory'
import { type CollisionSound, type SoundPlayer, collisionSoundOf } from '../../sound/collisionSound'
import { TrajectorySampler } from '../TrajectorySampler'
import { QUALITY_PRESETS, type QualityPreset, type RenderQuality } from '../renderQuality'
import { StageScene } from './StageScene'

/** 衝突から音を求める式。鳴らさないなら `null`。 */
type SoundOf = (collision: TrajectoryCollision, screenX: number) => CollisionSound | null

/** 使う描画の機能（テストでは偽物に差し替える）。 */
export type StageRenderer = {
  readonly shadowMap: { enabled: boolean }
  render(scene: Scene, camera: Camera): void
  setSize(width: number, height: number, updateStyle?: boolean): void
  setPixelRatio(ratio: number): void
  dispose(): void
}

/** 描画のきっかけと時刻（テストでは偽物に差し替える）。 */
export type FrameScheduler = {
  now(): number
  requestFrame(callback: () => void): number
  cancelFrame(id: number): void
}

const browserScheduler: FrameScheduler = {
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
}

/**
 * これより前の衝突は、音を鳴らさずに飛ばす（ミリ秒）。タブが裏に回って描画が止まっていた後などに、
 * たまった音をまとめて鳴らさないため。
 */
const STALE_SOUND_MS = 100

function createWebGLRenderer(canvas: HTMLCanvasElement, preset: QualityPreset): StageRenderer {
  return new WebGLRenderer({ canvas, alpha: true, antialias: preset.antialias })
}

/**
 * three.js で演出を描く（07 の `ThreeStagePlayer`）。旧実装の `DiceWorld` から、描画だけを移植した。
 *
 * - 経過時間に合わせて軌跡を補間して描く（`TrajectorySampler`）。描画が追いつかなければ、その時刻まで飛ばす
 * - 再生の終わりはタイマーで決める。タブが裏に回って描画が止まっても、演出の長さは端末ごとに変わらない
 * - キャンバスがなくても（画面に出ていなくても）、軌跡の長さだけ待って終える
 * - 終わった後は、最後の姿勢のまま置いておく
 * - 衝突音は、描くたびに、前に描いてから今までに起きた衝突の分を鳴らす（09 の5章の4）。
 *   左右の定位は、そのときのカメラで、ダイスが画面のどこに見えるかで決める。描いていないときは鳴らさない
 *
 * 合計カードは画面の部品が出す。ここでは、描いた姿勢の上面の合計を知らせる（`onTopSum`）。
 * 物理エンジンは参照しない（09 の I-4）。
 */
export class ThreeStagePlayer implements StagePlayer, StageSurface {
  private readonly stage: StageScene
  private readonly createRenderer: (
    canvas: HTMLCanvasElement,
    preset: QualityPreset,
  ) => StageRenderer
  private readonly scheduler: FrameScheduler
  private readonly pixelRatio: () => number
  private readonly sound: SoundPlayer | null
  private readonly soundOf: SoundOf
  private quality: RenderQuality
  private renderer: StageRenderer | null = null
  private size = { width: 1, height: 1 }
  private playing = false
  /** 演出していないときに予約した描画（カメラを回したときなど）。 */
  private idleFrame: number | null = null

  constructor(params: {
    quality: RenderQuality
    createRenderer?: (canvas: HTMLCanvasElement, preset: QualityPreset) => StageRenderer
    scheduler?: FrameScheduler
    /** `devicePixelRatio`。 */
    pixelRatio?: () => number
    /** 衝突音を鳴らす先（なければ鳴らさない）。 */
    sound?: SoundPlayer
    /** 衝突から音を求める式（音の調整パネルが差し替える）。 */
    soundOf?: SoundOf
  }) {
    this.quality = params.quality
    this.stage = new StageScene(params.quality)
    this.createRenderer = params.createRenderer ?? createWebGLRenderer
    this.scheduler = params.scheduler ?? browserScheduler
    this.pixelRatio = params.pixelRatio ?? (() => window.devicePixelRatio)
    this.sound = params.sound ?? null
    this.soundOf = params.soundOf ?? collisionSoundOf
  }

  attach(canvas: HTMLCanvasElement): void {
    this.detach()
    const preset = QUALITY_PRESETS[this.quality]
    const renderer = this.createRenderer(canvas, preset)
    renderer.shadowMap.enabled = preset.shadowMapSize > 0
    this.renderer = renderer
    this.applySize()
  }

  detach(): void {
    if (this.idleFrame !== null) {
      this.scheduler.cancelFrame(this.idleFrame)
      this.idleFrame = null
    }
    this.renderer?.dispose()
    this.renderer = null
  }

  resize(width: number, height: number): void {
    this.size = { width: Math.max(1, width), height: Math.max(1, height) }
    this.applySize()
  }

  orbit(deltaX: number, deltaY: number): void {
    this.stage.orbit(deltaX, deltaY)
    this.requestRender()
  }

  showDice(diceCount: number, faces: readonly DieFace[] | null): void {
    if (this.playing) {
      return
    }
    this.stage.setDiceCount(diceCount)
    if (faces !== null && faces.length === diceCount) {
      this.stage.restWith(faces)
    }
    this.requestRender()
  }

  setQuality(quality: RenderQuality): void {
    if (quality === this.quality) {
      return
    }
    this.quality = quality
    this.stage.setQuality(quality)
    // アンチエイリアスは描画の部品を作るときにしか決められないので、キャンバスをつなぎ直したときに変わる
    if (this.renderer !== null) {
      this.renderer.shadowMap.enabled = QUALITY_PRESETS[quality].shadowMapSize > 0
      this.applySize()
    }
  }

  play(request: StagePlayRequest): Promise<void> {
    const sampler = new TrajectorySampler(request.trajectory, request.faces)
    const positions = new Float32Array(sampler.diceCount * 3)
    const rotations = new Float32Array(sampler.diceCount * 4)
    const { signal, onTopSum } = request
    this.stage.setDiceCount(sampler.diceCount)
    this.playing = true
    const started = this.scheduler.now()
    let lastTopSum: number | null = null
    /** ここまでの時刻の衝突は、音を鳴らした（か、飛ばした）。 */
    let soundedUntil = Number.NEGATIVE_INFINITY

    const draw = (timeMs: number) => {
      sampler.sample(timeMs, positions, rotations)
      this.stage.setPoses(positions, rotations)
      const renderer = this.renderer
      if (renderer === null) {
        return
      }
      renderer.render(this.stage.scene, this.stage.camera)
      // 合計カードには、描いた姿勢の上面を出す（回転を足した後。09 の5章の3）
      const topSum = TrajectorySampler.topFaces(rotations).reduce<number>(
        (sum, face) => sum + face,
        0,
      )
      if (topSum !== lastTopSum) {
        lastTopSum = topSum
        onTopSum?.(topSum)
      }
    }

    /** 前に鳴らしてから `timeMs` までの衝突音を鳴らす。`draw(timeMs)` の後に呼ぶ（ダイスの位置を使う）。 */
    const playSounds = (timeMs: number) => {
      const sound = this.sound
      if (sound !== null && this.renderer !== null) {
        for (const collision of sampler.collisionsBetween(soundedUntil, timeMs)) {
          if (timeMs - collision.timeMs > STALE_SOUND_MS) {
            continue
          }
          const offset = collision.dieIndex * 3
          const screenX = this.stage.screenXOf(
            positions[offset]!,
            positions[offset + 1]!,
            positions[offset + 2]!,
          )
          const collisionSound = this.soundOf(collision, screenX)
          if (collisionSound !== null) {
            sound.play(collisionSound)
          }
        }
      }
      soundedUntil = timeMs
    }

    return new Promise((resolve) => {
      let frame: number | null = null
      const finish = () => {
        clearTimeout(timer)
        if (frame !== null) {
          this.scheduler.cancelFrame(frame)
        }
        signal?.removeEventListener('abort', finish)
        // 最後の姿勢にして終える（中断されたときも、結果の姿勢を見せる）
        draw(sampler.durationMs)
        // 中断されたら、残りの衝突音は鳴らさない
        if (signal?.aborted !== true) {
          playSounds(sampler.durationMs)
        }
        this.playing = false
        resolve()
      }
      const onFrame = () => {
        const timeMs = this.scheduler.now() - started
        draw(timeMs)
        playSounds(timeMs)
        frame = this.scheduler.requestFrame(onFrame)
      }
      const timer = setTimeout(finish, sampler.durationMs)
      if (signal?.aborted === true) {
        finish()
        return
      }
      signal?.addEventListener('abort', finish, { once: true })
      onFrame()
    })
  }

  /** 部品をすべて手放す。 */
  dispose(): void {
    this.detach()
    this.stage.dispose()
  }

  private applySize(): void {
    const renderer = this.renderer
    if (renderer === null) {
      return
    }
    const { width, height } = this.size
    renderer.setPixelRatio(Math.min(this.pixelRatio(), QUALITY_PRESETS[this.quality].maxPixelRatio))
    renderer.setSize(width, height, false)
    this.stage.setAspect(width / height)
    this.requestRender()
  }

  /** 演出していないときに、次の描画のきっかけで1回描く（演出中は毎回描いているので要らない）。 */
  private requestRender(): void {
    if (this.playing || this.renderer === null || this.idleFrame !== null) {
      return
    }
    this.idleFrame = this.scheduler.requestFrame(() => {
      this.idleFrame = null
      this.renderer?.render(this.stage.scene, this.stage.camera)
    })
  }
}
