import { describe, expect, it } from 'vitest'
import { HostSessionId } from '../../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../../domain/shared/TrajectoryId'
import { TRAJECTORY_FORMAT_VERSION, trajectoryCodec } from '../../../trajectory/TrajectoryCodec'
import { handleSimulationRequest } from '../handleSimulationRequest'

describe('handleSimulationRequest', () => {
  it('事前選別に通れば、エンコード済みの軌跡とメタ情報を返し、バイナリを transfer に入れる', () => {
    // 事前選別で捨てられることもあるので、通るまでシードを変える
    const accepted = [1, 2, 3, 4, 5]
      .map((seed) => handleSimulationRequest({ id: seed, seed, diceCount: 2 }))
      .find(({ response }) => response.kind === 'accepted')
    if (accepted === undefined || accepted.response.kind !== 'accepted') {
      throw new Error('事前選別に通る軌跡がなかった')
    }
    const { response, transfer } = accepted

    expect(transfer).toEqual([response.payload])
    expect(response.trajectory).toMatchObject({
      formatVersion: TRAJECTORY_FORMAT_VERSION,
      diceCount: 2,
      seed: response.id,
    })
    const decoded = trajectoryCodec.decode(
      trajectoryCodec.stamp(response.payload, {
        hostSessionId: HostSessionId.of(1),
        trajectoryId: TrajectoryId.of(1),
      }),
    )
    expect(decoded?.naturalFaces).toEqual(response.trajectory.naturalFaces)
    expect(response.steps).toBeGreaterThan(0)
  })

  it('かかった時間を測る', () => {
    let clock = 100
    const { response } = handleSimulationRequest({ id: 1, seed: 1, diceCount: 1 }, () => {
      clock += 25

      return clock
    })

    expect(response).toMatchObject({ elapsedMs: 25 })
  })

  it('不正な依頼は例外にせず、失敗の応答にする', () => {
    expect(handleSimulationRequest({ id: 7, seed: 0, diceCount: 2 })).toMatchObject({
      response: { id: 7, kind: 'failed' },
      transfer: [],
    })
    expect(handleSimulationRequest({ id: 8, seed: 1, diceCount: 11 }).response).toMatchObject({
      id: 8,
      kind: 'failed',
    })
  })
})
