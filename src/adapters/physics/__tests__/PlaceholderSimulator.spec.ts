import { describe, expect, it } from 'vitest'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import {
  PLACEHOLDER_FORMAT_VERSION,
  placeholderDecoder,
  placeholderHeaders,
} from '../../trajectory/PlaceholderTrajectory'
import { PlaceholderSimulator } from '../PlaceholderSimulator'

describe('PlaceholderSimulator', () => {
  const simulator = new PlaceholderSimulator({
    formatVersion: PLACEHOLDER_FORMAT_VERSION,
    durationMs: 1200,
  })

  it('ダイス数の分だけ、1〜6 の自然な出目を返す。演出の長さは固定', async () => {
    const result = await simulator.simulate(AnimationSeed.of(12345), DiceCount.of(10))

    expect(result.trajectory.naturalFaces).toHaveLength(10)
    expect(result.trajectory.naturalFaces.every((face) => face >= 1 && face <= 6)).toBe(true)
    expect(result.trajectory).toMatchObject({
      formatVersion: PLACEHOLDER_FORMAT_VERSION,
      diceCount: 10,
      frameCount: 1,
      durationMs: 1200,
      seed: 12345,
    })
  })

  it('同じシードなら同じ出目、違うシードなら（たいてい）違う出目', async () => {
    const a = await simulator.simulate(AnimationSeed.of(1), DiceCount.of(5))
    const b = await simulator.simulate(AnimationSeed.of(1), DiceCount.of(5))
    const c = await simulator.simulate(AnimationSeed.of(2), DiceCount.of(5))

    expect(a.trajectory.naturalFaces).toEqual(b.trajectory.naturalFaces)
    expect(a.trajectory.naturalFaces).not.toEqual(c.trajectory.naturalFaces)
  })

  it('軌跡 ID を書き込むと、ヘッダーとして読める。書き込む前は読めない', async () => {
    const { payload } = await simulator.simulate(AnimationSeed.of(7), DiceCount.of(2))
    const ref = { hostSessionId: HostSessionId.of(42), trajectoryId: TrajectoryId.of(3) }

    expect(placeholderHeaders.read(payload)).toBeNull()
    const stamped = placeholderHeaders.stamp(payload, ref)
    expect(placeholderHeaders.read(stamped)).toEqual({
      formatVersion: PLACEHOLDER_FORMAT_VERSION,
      hostSessionId: 42,
      trajectoryId: 3,
      diceCount: 2,
    })
    // 元のバイナリは変えない
    expect(placeholderHeaders.read(payload)).toBeNull()
  })

  it('長さの違うバイナリは読めない', () => {
    expect(placeholderHeaders.read(new ArrayBuffer(3))).toBeNull()
  })

  it('デコードすると、自然な出目で止まっている長さ0の軌跡になる（再生の経路を時間をかけずに通す）', async () => {
    const { payload, trajectory } = await simulator.simulate(AnimationSeed.of(7), DiceCount.of(3))
    const ref = { hostSessionId: HostSessionId.of(42), trajectoryId: TrajectoryId.of(3) }

    expect(placeholderDecoder.decode(payload)).toBeNull()
    const decoded = placeholderDecoder.decode(placeholderHeaders.stamp(payload, ref))
    expect(decoded).toMatchObject({
      header: { ...ref, diceCount: 3 },
      frameCount: 1,
      durationMs: 0,
      naturalFaces: trajectory.naturalFaces,
      seed: 7,
      collisions: [],
    })
    expect(decoded?.positions).toHaveLength(9)
    expect(decoded?.rotations).toHaveLength(12)
  })
})
