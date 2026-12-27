import { Box, Material } from 'cannon-es'
import { describe, expect, it } from 'vitest'
import { AnimationSeed } from '../../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../../domain/shared/DiceCount'
import { HostSessionId } from '../../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../../domain/shared/TrajectoryId'
import { trajectoryCodec } from '../../../trajectory/TrajectoryCodec'
import { DIE_SIZE, TRAY, topFaceOf } from '../../../trajectory/geometry'
import {
  DEFAULT_SIMULATION_PARAMETERS,
  STEP_RATE,
  type SimulationOutcome,
  createUncarvedDie,
  simulateTrajectory,
} from '../simulateTrajectory'

/*
 * 物理エンジンを実際に動かすテスト。cannon-es の版で軌跡そのものは変わり得るので、
 * 特定の座標ではなく、事前選別に通った軌跡が満たすべき条件を確かめる。
 */

const SEEDS = [1, 2, 3, 4, 5].map((value) => AnimationSeed.of((value * 2654435761) >>> 0))

function accepted(outcome: SimulationOutcome) {
  if (outcome.kind !== 'accepted') {
    throw new Error(`事前選別で捨てられた: ${outcome.reason}`)
  }

  return outcome.recording
}

/** 既定の設定で事前選別に通る、最初のシード。 */
function acceptedSeed(diceCount: DiceCount): AnimationSeed {
  const seed = SEEDS.find(
    (candidate) => simulateTrajectory(candidate, diceCount).kind === 'accepted',
  )
  if (seed === undefined) {
    throw new Error('事前選別に通るシードがない')
  }

  return seed
}

describe('createUncarvedDie', () => {
  it('目を彫っていない一様な立方体（09 の I-6）: 箱1つで、ずらしも回転もなく、慣性はどの軸も同じ', () => {
    const die = createUncarvedDie(new Material('die'))
    const half = DIE_SIZE / 2

    expect(die.shapes).toHaveLength(1)
    expect(die.shapes[0]).toBeInstanceOf(Box)
    expect((die.shapes[0] as Box).halfExtents.toArray()).toEqual([half, half, half])
    expect(die.shapeOffsets[0]!.toArray()).toEqual([0, 0, 0])
    expect(die.shapeOrientations[0]!.toArray()).toEqual([0, 0, 0, 1])
    expect(die.inertia.y).toBe(die.inertia.x)
    expect(die.inertia.z).toBe(die.inertia.x)
  })
})

describe('simulateTrajectory', () => {
  it('演出の長さの平均は3秒くらい（Q-28・Q-60）', () => {
    const diceCount = DiceCount.of(2)
    const durations = Array.from({ length: 60 }, (_, index) =>
      simulateTrajectory(AnimationSeed.of(((index + 1) * 2654435761) >>> 0), diceCount),
    ).flatMap((outcome) => (outcome.kind === 'accepted' ? [outcome.steps / STEP_RATE] : []))
    const average = durations.reduce((sum, seconds) => sum + seconds, 0) / durations.length

    expect(average).toBeGreaterThan(2.5)
    expect(average).toBeLessThan(3.5)
  })

  describe.each([1, 2, 10])('ダイス %i 個', (count) => {
    const diceCount = DiceCount.of(count)
    const outcomes = SEEDS.map((seed) => simulateTrajectory(seed, diceCount))
    const recordings = outcomes.flatMap((outcome) =>
      outcome.kind === 'accepted' ? [outcome.recording] : [],
    )

    it('たいていは事前選別に通る', () => {
      expect(recordings.length).toBeGreaterThanOrEqual(4)
    })

    it('記録は、間引いたフレームの位置と姿勢を持ち、上限の時間より短い', () => {
      for (const recording of recordings) {
        const frameCount = recording.positions.length / (count * 3)
        const durationMs = ((frameCount - 1) * 1000) / recording.frameRate

        expect(recording.frameRate).toBe(DEFAULT_SIMULATION_PARAMETERS.frameRate)
        expect(Number.isInteger(frameCount)).toBe(true)
        expect(recording.rotations).toHaveLength(frameCount * count * 4)
        expect(durationMs).toBeGreaterThanOrEqual(DEFAULT_SIMULATION_PARAMETERS.minDurationMs)
        expect(durationMs).toBeLessThanOrEqual(DEFAULT_SIMULATION_PARAMETERS.maxDurationMs)
      }
    })

    it('最後のフレームで、全ダイスがトレイの中で平らに止まり、上面が自然な出目になっている', () => {
      const minAlignment = Math.cos((DEFAULT_SIMULATION_PARAMETERS.maxTiltDegrees * Math.PI) / 180)
      for (const recording of recordings) {
        const lastFrame = recording.positions.length / (count * 3) - 1

        recording.naturalFaces.forEach((face, die) => {
          const sample = lastFrame * count + die
          const [x, y, z] = Array.from(recording.positions).slice(sample * 3, sample * 3 + 3)
          const [qx, qy, qz, qw] = Array.from(recording.rotations).slice(sample * 4, sample * 4 + 4)
          const top = topFaceOf(qx!, qy!, qz!, qw!)

          expect(Math.hypot(x!, z!)).toBeLessThan(TRAY.radius)
          expect(y).toBeGreaterThan(0.4)
          expect(top.face).toBe(face)
          expect(top.alignment).toBeGreaterThanOrEqual(minAlignment)
        })
      }
    })

    it('衝突イベントは時刻の順で、演出の長さの中に収まる', () => {
      for (const recording of recordings) {
        const durationMs =
          ((recording.positions.length / (count * 3) - 1) * 1000) / recording.frameRate
        const times = recording.collisions.map((collision) => collision.timeMs)

        expect(recording.collisions.length).toBeGreaterThan(0)
        expect(recording.collisions.some((collision) => collision.target === 'floor')).toBe(true)
        expect(times).toEqual([...times].sort((a, b) => a - b))
        expect(Math.max(...times)).toBeLessThanOrEqual(durationMs)
        for (const collision of recording.collisions) {
          expect(collision.dieIndex).toBeLessThan(count)
          expect(collision.impactVelocity).toBeGreaterThanOrEqual(0)
        }
      }
    })

    it('軌跡コーデックでエンコードでき、量子化の範囲に収まる', () => {
      const ref = { hostSessionId: HostSessionId.of(1), trajectoryId: TrajectoryId.of(1) }
      for (const recording of recordings) {
        const result = trajectoryCodec.encode(recording)
        const decoded = trajectoryCodec.decode(trajectoryCodec.stamp(result.payload, ref))

        expect(decoded?.naturalFaces).toEqual(recording.naturalFaces)
        expect(result.trajectory.durationMs).toBeLessThanOrEqual(10_000)
      }
    })
  })

  it('同じシードなら同じ軌跡、違うシードなら違う軌跡', () => {
    const diceCount = DiceCount.of(3)

    const a = simulateTrajectory(SEEDS[0]!, diceCount)
    const b = simulateTrajectory(SEEDS[0]!, diceCount)
    const c = simulateTrajectory(SEEDS[1]!, diceCount)

    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
  })

  it('記録のフレームレートを下げると、同じ動きを間引いたものになる', () => {
    const diceCount = DiceCount.of(2)
    const seed = acceptedSeed(diceCount)

    const at60 = accepted(simulateTrajectory(seed, diceCount))
    const at30 = accepted(
      simulateTrajectory(seed, diceCount, { ...DEFAULT_SIMULATION_PARAMETERS, frameRate: 30 }),
    )

    const frames30 = at30.positions.length / 6
    const frames60 = at60.positions.length / 6
    expect(frames30).toBe(Math.ceil((frames60 - 1) / 2) + 1)
    for (let frame = 0; frame < frames30 && frame * 2 < frames60; frame++) {
      expect(at30.positions.slice(frame * 6, frame * 6 + 6)).toEqual(
        at60.positions.slice(frame * 12, frame * 12 + 6),
      )
    }
    expect(at30.collisions).toEqual(at60.collisions)
  })

  describe('事前選別', () => {
    const diceCount = DiceCount.of(2)

    it('上限の時間のうちに静止しなければ捨てる', () => {
      const outcome = simulateTrajectory(SEEDS[0]!, diceCount, {
        ...DEFAULT_SIMULATION_PARAMETERS,
        maxDurationMs: 200,
      })

      expect(outcome).toEqual({ kind: 'rejected', reason: 'timeout', steps: 24 })
    })

    it('静止までが短すぎれば捨てる', () => {
      const outcome = simulateTrajectory(acceptedSeed(diceCount), diceCount, {
        ...DEFAULT_SIMULATION_PARAMETERS,
        minDurationMs: 9_000,
      })

      expect(outcome).toMatchObject({ kind: 'rejected', reason: 'tooShort' })
    })

    it('傾いたまま止まれば捨てる（許す傾きを0にすると、わずかな傾きでも捨てる）', () => {
      const outcome = simulateTrajectory(acceptedSeed(diceCount), diceCount, {
        ...DEFAULT_SIMULATION_PARAMETERS,
        maxTiltDegrees: 0,
      })

      expect(outcome).toMatchObject({ kind: 'rejected', reason: 'tilted' })
    })
  })

  it('刻み（120Hz）を割り切らないフレームレートは拒否する', () => {
    for (const frameRate of [0, 50, 7.5]) {
      expect(() =>
        simulateTrajectory(SEEDS[0]!, DiceCount.of(1), {
          ...DEFAULT_SIMULATION_PARAMETERS,
          frameRate,
        }),
      ).toThrow(RangeError)
    }
  })
})
