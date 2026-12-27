import { describe, expect, it } from 'vitest'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import { InMemoryTrajectoryCache } from '../InMemoryTrajectoryCache'

const sessionA = HostSessionId.of(1)
const sessionB = HostSessionId.of(2)
const ref = (hostSessionId: HostSessionId, n: number) => ({
  hostSessionId,
  trajectoryId: TrajectoryId.of(n),
})
const bytes = (...values: number[]) => new Uint8Array(values).buffer

describe('InMemoryTrajectoryCache', () => {
  it('軌跡 ID とセッションの組で、入れて・引いて・消す', () => {
    const cache = new InMemoryTrajectoryCache()
    const payload = bytes(1, 2)

    cache.put(ref(sessionA, 1), payload)

    expect(cache.get(ref(sessionA, 1))).toBe(payload)
    expect(cache.get(ref(sessionB, 1))).toBeNull()
    cache.delete(ref(sessionA, 1))
    expect(cache.get(ref(sessionA, 1))).toBeNull()
    expect(cache.idsOf(sessionA)).toEqual([])
  })

  it('セッションごとの軌跡 ID を、入れた順に返す', () => {
    const cache = new InMemoryTrajectoryCache()
    cache.put(ref(sessionA, 3), bytes(3))
    cache.put(ref(sessionA, 1), bytes(1))
    cache.put(ref(sessionB, 2), bytes(2))

    expect(cache.idsOf(sessionA)).toEqual([3, 1])
    expect(cache.idsOf(sessionB)).toEqual([2])
  })

  it('指定したセッション以外の軌跡をすべて消す', () => {
    const cache = new InMemoryTrajectoryCache()
    cache.put(ref(sessionA, 1), bytes(1))
    cache.put(ref(sessionB, 1), bytes(2))

    cache.retainOnly(sessionB)

    expect(cache.idsOf(sessionA)).toEqual([])
    expect(cache.idsOf(sessionB)).toEqual([1])
  })
})
