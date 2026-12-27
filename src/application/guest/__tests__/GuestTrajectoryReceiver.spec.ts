import { describe, expect, it } from 'vitest'
import { InMemoryTrajectoryCache } from '../../../adapters/trajectory/InMemoryTrajectoryCache'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { FormatVersion } from '../../../domain/shared/FormatVersion'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import { FakeSimulator, fakeHeaders } from '../../host/__tests__/fakeTrajectory'
import type { TrajectoryAck } from '../../protocol/messages'
import { GuestTrajectoryReceiver } from '../GuestTrajectoryReceiver'

const formatVersion = FormatVersion.of(1)
const sessionA = HostSessionId.of(1)
const sessionB = HostSessionId.of(2)

/** ホストが作ってヘッダーに ID を書き込んだのと同じ、偽の軌跡のバイナリ。 */
async function trajectory(
  hostSessionId: HostSessionId,
  n: number,
  version: FormatVersion = formatVersion,
): Promise<ArrayBuffer> {
  const result = await new FakeSimulator(version).simulate(AnimationSeed.of(n), DiceCount.of(2))

  return fakeHeaders.stamp(result!.payload, { hostSessionId, trajectoryId: TrajectoryId.of(n) })
}

function setup() {
  const cache = new InMemoryTrajectoryCache()
  const acks: TrajectoryAck[] = []
  const diagnostics: string[] = []
  const receiver = new GuestTrajectoryReceiver({
    cache,
    headers: fakeHeaders,
    formatVersion,
    acknowledge: (ack) => acks.push(ack),
    diagnostic: (message) => diagnostics.push(message),
  })

  return { cache, acks, diagnostics, receiver }
}

describe('GuestTrajectoryReceiver.receive', () => {
  it('キャッシュに入れて、受信確認を返す', async () => {
    const { cache, acks, receiver } = setup()
    const payload = await trajectory(sessionA, 1)

    receiver.receive(payload)

    expect(cache.get({ hostSessionId: sessionA, trajectoryId: TrajectoryId.of(1) })).toBe(payload)
    expect(acks).toEqual([{ hostSessionId: sessionA, trajectoryId: 1 }])
  })

  it('ヘッダーが壊れている・データ形式の版が違うものは捨て、受信確認も返さない', async () => {
    const { cache, acks, diagnostics, receiver } = setup()

    receiver.receive(new ArrayBuffer(3))
    receiver.receive(await trajectory(sessionA, 1, FormatVersion.of(2)))

    expect(cache.idsOf(sessionA)).toEqual([])
    expect(acks).toEqual([])
    expect(diagnostics).toHaveLength(2)
  })

  it('ホストのセッションが変わったら、古いセッションの軌跡を捨てる（Q-36）', async () => {
    const { cache, receiver } = setup()
    receiver.receive(await trajectory(sessionA, 1))
    receiver.receive(await trajectory(sessionA, 2))

    receiver.receive(await trajectory(sessionB, 1))

    expect(cache.idsOf(sessionA)).toEqual([])
    expect(cache.idsOf(sessionB)).toEqual([1])
  })
})

describe('GuestTrajectoryReceiver.cachedFor', () => {
  it('手元の軌跡を、ホストのセッションと組にして返す。セッションが分からなければ null', async () => {
    const { receiver } = setup()
    receiver.receive(await trajectory(sessionA, 1))
    receiver.receive(await trajectory(sessionA, 2))

    expect(receiver.cachedFor(sessionA)).toEqual({ hostSessionId: sessionA, trajectoryIds: [1, 2] })
    expect(receiver.cachedFor(sessionB)).toEqual({ hostSessionId: sessionB, trajectoryIds: [] })
    expect(receiver.cachedFor(null)).toBeNull()
  })
})
