import type { Scene } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DecodedTrajectory,
  TrajectoryCollision,
} from '../../../../application/ports/Trajectory'
import { AnimationSeed } from '../../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../../domain/shared/DiceCount'
import { DieFace } from '../../../../domain/shared/DieFace'
import { FormatVersion } from '../../../../domain/shared/FormatVersion'
import { HostSessionId } from '../../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../../domain/shared/TrajectoryId'
import type { CollisionSound } from '../../../sound/collisionSound'
import { type FrameScheduler, type StageRenderer, ThreeStagePlayer } from '../ThreeStagePlayer'

/**
 * 1個のダイスが、1秒（30Hz・31フレーム）で x = 0 から 3 まで動く。自然な出目は1（y+ が上）。
 * `tumble` なら、前半（15フレーム目まで）は x 軸まわりに 90° 回っていて、4（z−）が上になっている。
 */
function trajectory(
  params: { tumble?: boolean; collisions?: TrajectoryCollision[] } = {},
): DecodedTrajectory {
  const frameCount = 31
  const positions = new Float32Array(frameCount * 3)
  const rotations = new Float32Array(frameCount * 4)
  for (let frame = 0; frame < frameCount; frame++) {
    positions.set([(frame * 3) / (frameCount - 1), 0.5, 0], frame * 3)
    rotations.set(
      params.tumble === true && frame < 16 ? [Math.SQRT1_2, 0, 0, Math.SQRT1_2] : [0, 0, 0, 1],
      frame * 4,
    )
  }

  return {
    header: {
      formatVersion: FormatVersion.of(1),
      hostSessionId: HostSessionId.of(1),
      trajectoryId: TrajectoryId.of(1),
      diceCount: DiceCount.of(1),
    },
    frameRate: 30,
    frameCount,
    durationMs: 1000,
    naturalFaces: [DieFace.of(1)],
    seed: AnimationSeed.of(1),
    positions,
    rotations,
    collisions: params.collisions ?? [],
  }
}

/** 床に当たる衝突。 */
function hit(timeMs: number): TrajectoryCollision {
  return { timeMs, dieIndex: 0, target: 'floor', impactVelocity: 50, angularVelocity: 100 }
}

/** 描画のきっかけを手で進める。時刻は偽のタイマーの時刻に合わせる。 */
class ManualScheduler implements FrameScheduler {
  private callbacks = new Map<number, () => void>()
  private nextId = 1

  now(): number {
    return Date.now()
  }

  requestFrame(callback: () => void): number {
    const id = this.nextId++
    this.callbacks.set(id, callback)
    return id
  }

  cancelFrame(id: number): void {
    this.callbacks.delete(id)
  }

  /** 予約された描画を1回分行う。 */
  flush(): void {
    const callbacks = [...this.callbacks.values()]
    this.callbacks.clear()
    for (const callback of callbacks) {
      callback()
    }
  }

  get pending(): number {
    return this.callbacks.size
  }
}

function setup() {
  const scheduler = new ManualScheduler()
  const renders: number[] = []
  let player: ThreeStagePlayer | null = null
  const renderer: StageRenderer = {
    shadowMap: { enabled: false },
    render: vi.fn((scene: Scene) => {
      // 描いた時点の、1個目のダイスの x
      const die = scene.children.find((child) => child.type === 'Group')
      renders.push(die?.position.x ?? Number.NaN)
    }),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    dispose: vi.fn(),
  }
  const sounds: (CollisionSound & { atMs: number })[] = []
  const started = Date.now()
  player = new ThreeStagePlayer({
    quality: 'low',
    createRenderer: () => renderer,
    scheduler,
    pixelRatio: () => 3,
    sound: { play: (sound) => sounds.push({ ...sound, atMs: Date.now() - started }) },
  })

  return { player, renderer, scheduler, renders, sounds }
}

const canvas = {} as HTMLCanvasElement

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ThreeStagePlayer', () => {
  it('経過時間に合わせて描き、軌跡の長さが過ぎたら最後の姿勢で終える', async () => {
    const { player, scheduler, renders } = setup()
    player.attach(canvas)
    const finished = vi.fn()

    void player.play({ trajectory: trajectory(), faces: [DieFace.of(4)] }).then(finished)
    vi.advanceTimersByTime(500)
    scheduler.flush()

    expect(renders.at(-1)).toBeCloseTo(1.5, 5)
    expect(finished).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(500)
    expect(finished).toHaveBeenCalled()
    expect(renders.at(-1)).toBeCloseTo(3, 5)
    // 終わったら、描画のきっかけを残さない
    expect(scheduler.pending).toBe(0)
  })

  it('描画が止まっていても（タブが裏にあるなど）、軌跡の長さで終える', async () => {
    const { player } = setup()
    player.attach(canvas)
    const finished = vi.fn()

    void player.play({ trajectory: trajectory(), faces: [DieFace.of(1)] }).then(finished)
    await vi.advanceTimersByTimeAsync(1000)

    expect(finished).toHaveBeenCalled()
  })

  it('中断されたら、最後の姿勢にしてすぐ終える', async () => {
    const { player, renders } = setup()
    player.attach(canvas)
    const controller = new AbortController()
    const finished = vi.fn()

    void player
      .play({ trajectory: trajectory(), faces: [DieFace.of(1)], signal: controller.signal })
      .then(finished)
    controller.abort()
    await vi.advanceTimersByTimeAsync(0)

    expect(finished).toHaveBeenCalled()
    expect(renders.at(-1)).toBeCloseTo(3, 5)
  })

  it('キャンバスがなくても、軌跡の長さだけ待って終える', async () => {
    const { player, renderer } = setup()
    const finished = vi.fn()
    const onTopSum = vi.fn()

    void player.play({ trajectory: trajectory(), faces: [DieFace.of(1)], onTopSum }).then(finished)
    await vi.advanceTimersByTimeAsync(1000)

    expect(finished).toHaveBeenCalled()
    expect(renderer.render).not.toHaveBeenCalled()
    expect(onTopSum).not.toHaveBeenCalled()
  })

  it('描いた姿勢の上面の合計を、最初と変わったときに知らせる（面の回転を足した後）', async () => {
    const { player, scheduler } = setup()
    player.attach(canvas)
    const sums: number[] = []

    // 自然な出目1に、2を見せる回転（z 軸まわり）を足す。前半は z− が上なので、回転を足しても4のまま。
    // 最後は、見せる出目の2になる
    void player.play({
      trajectory: trajectory({ tumble: true }),
      faces: [DieFace.of(2)],
      onTopSum: (sum) => sums.push(sum),
    })
    vi.advanceTimersByTime(100)
    scheduler.flush()
    vi.advanceTimersByTime(100)
    scheduler.flush()
    expect(sums).toEqual([4])

    await vi.advanceTimersByTimeAsync(800)
    expect(sums).toEqual([4, 2])
  })

  it('描くたびに、前に描いてから今までの衝突音を鳴らす。左右の定位はダイスの画面の位置で決める', async () => {
    const { player, scheduler, sounds } = setup()
    player.attach(canvas)

    void player.play({
      trajectory: trajectory({ collisions: [hit(0), hit(150), hit(180), hit(400), hit(990)] }),
      faces: [DieFace.of(1)],
    })
    expect(sounds.map((sound) => sound.atMs)).toEqual([0])
    vi.advanceTimersByTime(200)
    scheduler.flush()
    expect(sounds.map((sound) => sound.atMs)).toEqual([0, 200, 200])
    // 定位は、そのときのダイスの位置（x = 0.6）が画面のどこに見えるか。x が正の側は画面の左
    expect(sounds[1]!.pan).toBeLessThan(0)
    expect(sounds[1]!.sample).toBe('dieToTray')

    // 最後の衝突は、描く前に終わっても鳴らす
    vi.advanceTimersByTime(250)
    scheduler.flush()
    await vi.advanceTimersByTimeAsync(550)
    expect(sounds.map((sound) => sound.atMs)).toEqual([0, 200, 200, 450, 1000])
  })

  it('描画が止まっていた間の衝突音は、まとめて鳴らさない', () => {
    const { player, scheduler, sounds } = setup()
    player.attach(canvas)

    void player.play({
      trajectory: trajectory({ collisions: [hit(100), hit(450), hit(560)] }),
      faces: [DieFace.of(1)],
    })
    vi.advanceTimersByTime(600)
    scheduler.flush()

    // 100ms より前の衝突（100ms・450ms）は飛ばす
    expect(sounds.map((sound) => sound.atMs)).toEqual([600])
  })

  it('中断されたら、残りの衝突音は鳴らさない。キャンバスがないときも鳴らさない', async () => {
    const attached = setup()
    attached.player.attach(canvas)
    const controller = new AbortController()
    void attached.player.play({
      trajectory: trajectory({ collisions: [hit(500)] }),
      faces: [DieFace.of(1)],
      signal: controller.signal,
    })
    controller.abort()
    await vi.advanceTimersByTimeAsync(1000)
    expect(attached.sounds).toEqual([])

    const detached = setup()
    void detached.player.play({
      trajectory: trajectory({ collisions: [hit(0), hit(990)] }),
      faces: [DieFace.of(1)],
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(detached.sounds).toEqual([])
  })

  it('大きさを渡すと、画素の密度を品質の上限に抑えて設定する', () => {
    const { player, renderer } = setup()
    player.resize(300, 200)
    player.attach(canvas)

    expect(renderer.setPixelRatio).toHaveBeenCalledWith(1)
    expect(renderer.setSize).toHaveBeenLastCalledWith(300, 200, false)
  })

  it('演出していないときは、カメラを回したら1回だけ描く', () => {
    const { player, renderer, scheduler } = setup()
    player.attach(canvas)
    scheduler.flush()
    vi.mocked(renderer.render).mockClear()

    player.orbit(10, 0)
    player.orbit(10, 0)
    scheduler.flush()

    expect(renderer.render).toHaveBeenCalledTimes(1)
  })

  it('品質を変えたら、影と画素の密度を変えて描き直す', () => {
    const { player, renderer, scheduler } = setup()
    player.attach(canvas)
    scheduler.flush()
    expect(renderer.shadowMap.enabled).toBe(false)
    vi.mocked(renderer.render).mockClear()

    player.setQuality('high')
    scheduler.flush()

    expect(renderer.shadowMap.enabled).toBe(true)
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(2)
    expect(renderer.render).toHaveBeenCalledTimes(1)
  })

  it('外すと、描画の部品を手放す', () => {
    const { player, renderer } = setup()
    player.attach(canvas)

    player.detach()

    expect(renderer.dispose).toHaveBeenCalled()
  })
})
