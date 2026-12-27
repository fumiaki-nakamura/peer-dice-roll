import { describe, expect, it } from 'vitest'
import type { DecodedTrajectory, TrajectoryCollision } from '../../../application/ports/Trajectory'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { DieFace } from '../../../domain/shared/DieFace'
import { FormatVersion } from '../../../domain/shared/FormatVersion'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import { TrajectorySampler } from '../TrajectorySampler'
import { fromAxisAngle } from '../quaternion'

const FRAME_RATE = 30

/**
 * テスト用の軌跡。ダイスごとに、フレームの番号から位置と姿勢を返す関数で作る。
 */
function trajectoryOf(params: {
  frameCount: number
  dice: readonly {
    position: (frame: number) => [number, number, number]
    rotation?: (frame: number) => readonly [number, number, number, number]
  }[]
  naturalFaces?: readonly number[]
  collisions?: readonly TrajectoryCollision[]
}): DecodedTrajectory {
  const { frameCount, dice } = params
  const positions = new Float32Array(frameCount * dice.length * 3)
  const rotations = new Float32Array(frameCount * dice.length * 4)
  for (let frame = 0; frame < frameCount; frame++) {
    dice.forEach((die, index) => {
      const sample = frame * dice.length + index
      positions.set(die.position(frame), sample * 3)
      rotations.set(die.rotation?.(frame) ?? [0, 0, 0, 1], sample * 4)
    })
  }

  return {
    header: {
      formatVersion: FormatVersion.of(1),
      hostSessionId: HostSessionId.of(1),
      trajectoryId: TrajectoryId.of(1),
      diceCount: DiceCount.of(dice.length),
    },
    frameRate: FRAME_RATE,
    frameCount,
    durationMs: ((frameCount - 1) * 1000) / FRAME_RATE,
    naturalFaces: (params.naturalFaces ?? dice.map(() => 1)).map((face) => DieFace.of(face)),
    seed: AnimationSeed.of(1),
    positions,
    rotations,
    collisions: params.collisions ?? [],
  }
}

const frameMs = (frame: number) => (frame * 1000) / FRAME_RATE
const faces = (...values: number[]) => values.map((value) => DieFace.of(value))

function sampled(sampler: TrajectorySampler, timeMs: number) {
  const positions = new Float32Array(sampler.diceCount * 3)
  const rotations = new Float32Array(sampler.diceCount * 4)
  sampler.sample(timeMs, positions, rotations)

  return { positions: Array.from(positions), rotations: Array.from(rotations) }
}

/** 半径2の円の上を、1フレームに 20° ずつ回る（30Hz で荒く記録した、なめらかな動き）。 */
const circle = (frame: number): [number, number, number] => {
  const angle = (frame * 20 * Math.PI) / 180
  return [2 * Math.cos(angle), 1, 2 * Math.sin(angle)]
}

describe('TrajectorySampler', () => {
  it('フレームの時刻では、記録した位置と姿勢をそのまま返す', () => {
    const trajectory = trajectoryOf({
      frameCount: 10,
      dice: [{ position: circle, rotation: (frame) => fromAxisAngle([0, 1, 0], frame * 0.3) }],
    })
    const sampler = new TrajectorySampler(trajectory, faces(1))

    for (const frame of [0, 3, 9]) {
      const { positions, rotations } = sampled(sampler, frameMs(frame))
      expect(positions).toEqual(Array.from(trajectory.positions.subarray(frame * 3, frame * 3 + 3)))
      rotations.forEach((value, i) =>
        expect(value).toBeCloseTo(trajectory.rotations[frame * 4 + i]!, 6),
      )
    }
  })

  it('範囲の外の時刻は、最初か最後のフレームにする', () => {
    const trajectory = trajectoryOf({ frameCount: 5, dice: [{ position: circle }] })
    const sampler = new TrajectorySampler(trajectory, faces(1))

    expect(sampled(sampler, -100).positions).toEqual(sampled(sampler, 0).positions)
    expect(sampled(sampler, 99_999).positions).toEqual(sampled(sampler, frameMs(4)).positions)
  })

  it('フレームの間は、曲線で補間する（線形より、元のなめらかな動きに近い）', () => {
    const trajectory = trajectoryOf({ frameCount: 10, dice: [{ position: circle }] })
    const sampler = new TrajectorySampler(trajectory, faces(1))

    // フレーム 4 と 5 の真ん中。本当の位置は、円の上の 90° の点
    const { positions } = sampled(sampler, frameMs(4.5))
    const truth = circle(4.5)
    const linear = circle(4).map((value, axis) => (value + circle(5)[axis]!) / 2)
    const errorOf = (point: readonly number[]) =>
      Math.hypot(...point.map((value, axis) => value - truth[axis]!))

    expect(errorOf(positions)).toBeLessThan(errorOf(linear) / 5)
  })

  it('衝突の前後の区間は線形補間にする。ほかのダイスには影響しない', () => {
    const trajectory = trajectoryOf({
      frameCount: 10,
      dice: [{ position: circle }, { position: circle }],
      collisions: [
        { timeMs: frameMs(5), dieIndex: 0, target: 'floor', impactVelocity: 1, angularVelocity: 0 },
      ],
    })
    const sampler = new TrajectorySampler(trajectory, faces(1, 1))

    const { positions } = sampled(sampler, frameMs(4.5))
    const linear = circle(4).map((value, axis) => (value + circle(5)[axis]!) / 2)
    positions.slice(0, 3).forEach((value, axis) => expect(value).toBeCloseTo(linear[axis]!, 5))
    const gap = (a: readonly number[], b: readonly number[]) =>
      Math.hypot(...a.map((value, axis) => value - b[axis]!))
    // 衝突のないダイスは曲線のまま
    expect(gap(positions.slice(3, 6), linear)).toBeGreaterThan(0.01)
    // 衝突から離れた区間は曲線のまま
    const far = sampled(sampler, frameMs(1.5)).positions
    const farLinear = circle(1).map((value, axis) => (value + circle(2)[axis]!) / 2)
    expect(gap(far.slice(0, 3), farLinear)).toBeGreaterThan(0.01)
  })

  it('止まっているダイスや、動き出し・止まり際でも、値が壊れない', () => {
    const trajectory = trajectoryOf({
      frameCount: 8,
      dice: [
        { position: () => [1, 0.5, 1] },
        { position: (frame) => (frame < 3 ? [0, 0.5, 0] : [frame - 3, 0.5, 0]) },
      ],
    })
    const sampler = new TrajectorySampler(trajectory, faces(1, 1))

    for (let time = 0; time <= trajectory.durationMs; time += 7) {
      const { positions, rotations } = sampled(sampler, time)
      expect([...positions, ...rotations].every(Number.isFinite)).toBe(true)
      expect(positions.slice(0, 3)).toEqual([1, 0.5, 1])
    }
  })

  it('姿勢は球面線形補間し、面の回転を足して、見せる出目が上を向く', () => {
    const trajectory = trajectoryOf({
      frameCount: 4,
      dice: [
        { position: () => [0, 0.5, 0] },
        {
          position: () => [1, 0.5, 0],
          rotation: (frame) => fromAxisAngle([0, 1, 0], (frame * Math.PI) / 6),
        },
      ],
      naturalFaces: [1, 1],
    })
    const sampler = new TrajectorySampler(trajectory, faces(6, 3))

    const { rotations } = sampled(sampler, frameMs(1.5))
    expect(Math.hypot(...rotations.slice(4, 8))).toBeCloseTo(1, 6)
    const end = sampled(sampler, trajectory.durationMs)
    expect(TrajectorySampler.topFaces(Float32Array.from(end.rotations))).toEqual([6, 3])
  })

  it('効果音のために、前に描いた時刻から今までの衝突を返す', () => {
    const collision = (timeMs: number): TrajectoryCollision => ({
      timeMs,
      dieIndex: 0,
      target: 'wall',
      impactVelocity: 1,
      angularVelocity: 1,
    })
    const trajectory = trajectoryOf({
      frameCount: 10,
      dice: [{ position: circle }],
      collisions: [collision(0), collision(100), collision(150)],
    })
    const sampler = new TrajectorySampler(trajectory, faces(1))

    expect(sampler.collisionsBetween(-1, 50).map((c) => c.timeMs)).toEqual([0])
    expect(sampler.collisionsBetween(50, 100).map((c) => c.timeMs)).toEqual([100])
    expect(sampler.collisionsBetween(100, 149)).toEqual([])
  })

  it('出目の数がダイス数と違えば作れない', () => {
    const trajectory = trajectoryOf({ frameCount: 2, dice: [{ position: circle }] })

    expect(() => new TrajectorySampler(trajectory, faces(1, 2))).toThrow(RangeError)
  })
})
