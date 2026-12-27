import { describe, expect, it } from 'vitest'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { DieFace } from '../../../domain/shared/DieFace'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import { simulateTrajectory } from '../../physics/worker/simulateTrajectory'
import { trajectoryCodec } from '../../trajectory/TrajectoryCodec'
import { topFaceOf } from '../../trajectory/geometry'
import { TrajectorySampler } from '../TrajectorySampler'

/*
 * 物理シミュレーション → エンコード → デコード → 面の回転を足して再生、を通して、
 * どの出目を見せても、最後にその出目が上を向いて止まることを確かめる（09 の P-1）。
 */

describe('物理の軌跡に面の回転を足して再生する', () => {
  it('自然な出目に関係なく、最後のフレームでは見せる出目が上を向く', () => {
    const ref = { hostSessionId: HostSessionId.of(1), trajectoryId: TrajectoryId.of(1) }
    let checked = 0

    for (const seed of [11, 22, 33, 44, 55]) {
      const outcome = simulateTrajectory(AnimationSeed.of(seed), DiceCount.of(6))
      if (outcome.kind !== 'accepted') {
        continue
      }
      const decoded = trajectoryCodec.decode(
        trajectoryCodec.stamp(trajectoryCodec.encode(outcome.recording).payload, ref),
      )!
      // 6個のダイスに、シードごとにずらした出目を見せる
      const faces = DieFace.ALL.map((_, die) => DieFace.of(((die + seed) % 6) + 1))
      const sampler = new TrajectorySampler(decoded, faces)
      const positions = new Float32Array(6 * 3)
      const rotations = new Float32Array(6 * 4)

      sampler.sample(decoded.durationMs, positions, rotations)

      expect(TrajectorySampler.topFaces(rotations)).toEqual(faces)
      for (let die = 0; die < 6; die++) {
        const [x, y, z, w] = Array.from(rotations.subarray(die * 4, die * 4 + 4))
        // 事前選別の傾き（2°）と量子化の誤差の範囲で、真上を向いている
        expect(topFaceOf(x!, y!, z!, w!).alignment).toBeGreaterThan(Math.cos((2.1 * Math.PI) / 180))
      }
      checked++
    }

    expect(checked).toBeGreaterThanOrEqual(3)
  })
})
