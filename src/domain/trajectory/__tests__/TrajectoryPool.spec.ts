import { describe, expect, it } from 'vitest'
import { AnimationSeed } from '../../shared/AnimationSeed'
import { DeviceId } from '../../shared/DeviceId'
import { DiceCount } from '../../shared/DiceCount'
import { DieFace } from '../../shared/DieFace'
import { FormatVersion } from '../../shared/FormatVersion'
import { HostSessionId } from '../../shared/HostSessionId'
import { TrajectoryId } from '../../shared/TrajectoryId'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { type SimulatedTrajectory, TrajectoryPool } from '../TrajectoryPool'

const two = DiceCount.of(2)
const three = DiceCount.of(3)
const version = FormatVersion.of(1)
const guestA = DeviceId.of('00000000-0000-4000-8000-00000000000a')
const guestB = DeviceId.of('00000000-0000-4000-8000-00000000000b')
const guestC = DeviceId.of('00000000-0000-4000-8000-00000000000c')
const id = TrajectoryId.of

function createPool(params: { capacity?: number; diceCount?: DiceCount } = {}) {
  return new TrajectoryPool({
    hostSessionId: HostSessionId.of(123),
    formatVersion: version,
    diceCount: params.diceCount ?? two,
    capacity: params.capacity,
  })
}

function simulated(
  diceCount: DiceCount = two,
  overrides: Partial<SimulatedTrajectory> = {},
): SimulatedTrajectory {
  return {
    formatVersion: version,
    diceCount,
    naturalFaces: Array.from({ length: diceCount }, () => DieFace.of(1)),
    frameCount: 180,
    durationMs: 3000,
    seed: AnimationSeed.of(42),
    ...overrides,
  }
}

/** 軌跡を `count` 個入れ、軌跡 ID を返す。 */
function fill(pool: TrajectoryPool, count: number) {
  return Array.from({ length: count }, () => pool.add(simulated(pool.diceCount))!.trajectoryId)
}

describe('TrajectoryPool の容量', () => {
  it('既定は3個で、空きがあるあいだ needsMore が真', () => {
    const pool = createPool()

    expect(pool.capacity).toBe(3)
    fill(pool, 2)
    expect(pool.needsMore()).toBe(true)
    fill(pool, 1)
    expect(pool.needsMore()).toBe(false)
  })

  it('満杯なら入れずに null を返す', () => {
    const pool = createPool({ capacity: 2 })
    fill(pool, 2)

    expect(pool.add(simulated())).toBeNull()
    expect(pool.trajectories).toHaveLength(2)
  })

  it('容量は2以上（T-1）', () => {
    expect(createPool({ capacity: 2 }).capacity).toBe(2)
    expectDomainError(() => createPool({ capacity: 1 }), 'INVALID_VALUE')
    expectDomainError(() => createPool({ capacity: 2.5 }), 'INVALID_VALUE')
  })
})

describe('TrajectoryPool.add', () => {
  it('軌跡 ID を1から順に振る。取り出した後も同じ ID は使わない（T-6）', () => {
    const pool = createPool()
    expect(fill(pool, 3)).toEqual([1, 2, 3])

    pool.take(two, [])
    expect(fill(pool, 1)).toEqual([4])
  })

  it('メタ情報を凍結して持つ', () => {
    const pool = createPool()
    const faces = [DieFace.of(3), DieFace.of(5)]
    const trajectory = pool.add(simulated(two, { naturalFaces: faces }))!
    faces[0] = DieFace.of(6)

    expect(trajectory).toEqual({
      trajectoryId: 1,
      diceCount: 2,
      naturalFaces: [3, 5],
      frameCount: 180,
      durationMs: 3000,
      seed: 42,
    })
    expect(Object.isFrozen(trajectory)).toBe(true)
    expect(Object.isFrozen(trajectory.naturalFaces)).toBe(true)
  })

  it('ダイス数が違う軌跡（シミュレーション中にダイス数が変わった）は入れずに null を返す。ID も使わない', () => {
    const pool = createPool()

    expect(pool.add(simulated(three))).toBeNull()
    expect(pool.trajectories).toHaveLength(0)
    expect(fill(pool, 1)).toEqual([1])
  })

  it('データ形式の版が違えば拒否する（T-8）', () => {
    const pool = createPool()

    expectDomainError(
      () => pool.add(simulated(two, { formatVersion: FormatVersion.of(2) })),
      'FORMAT_MISMATCH',
    )
  })

  it('自然な出目の数がダイス数と違えば拒否する', () => {
    const pool = createPool()

    expectDomainError(
      () => pool.add(simulated(two, { naturalFaces: [DieFace.of(1)] })),
      'INVALID_VALUE',
    )
  })

  it.each([0, 0x10000, 1.5])('フレーム数 %d は拒否する', (frameCount) => {
    const pool = createPool()

    expectDomainError(() => pool.add(simulated(two, { frameCount })), 'INVALID_VALUE')
  })

  it.each([0, 10_001, 1.5])('演出の長さ %d ミリ秒は拒否する（上限10秒。Q-28）', (durationMs) => {
    const pool = createPool()

    expectDomainError(() => pool.add(simulated(two, { durationMs })), 'INVALID_VALUE')
  })
})

describe('TrajectoryPool.changeDiceCount（T-1）', () => {
  it('ダイス数を変えたら、それまでの軌跡をすべて捨てる', () => {
    const pool = createPool()
    fill(pool, 3)

    pool.changeDiceCount(three)
    expect(pool.diceCount).toBe(3)
    expect(pool.trajectories).toHaveLength(0)
    expect(pool.add(simulated(two))).toBeNull()
    expect(pool.add(simulated(three))?.trajectoryId).toBe(4)
  })

  it('同じダイス数なら何もしない', () => {
    const pool = createPool()
    fill(pool, 2)

    pool.changeDiceCount(two)
    expect(pool.trajectories).toHaveLength(2)
  })
})

describe('TrajectoryPool の配信状況', () => {
  it('受信確認を記録する。同じ確認が重なっても1回分', () => {
    const pool = createPool()
    const [first] = fill(pool, 1)

    pool.markDelivered(first!, guestA)
    pool.markDelivered(first!, guestA)
    pool.markDelivered(first!, guestB)
    expect(pool.deliveredTo(first!)).toEqual([guestA, guestB])
  })

  it('プールにない軌跡の受信確認は無視する', () => {
    const pool = createPool()
    fill(pool, 1)

    pool.markDelivered(id(99), guestA)
    expect(pool.deliveredTo(id(99))).toBeNull()
  })

  it('未配信の軌跡を、先に入れた順に返す', () => {
    const pool = createPool()
    const [first, second, third] = fill(pool, 3)
    pool.markDelivered(second!, guestA)

    expect(pool.undeliveredFor(guestA).map((t) => t.trajectoryId)).toEqual([first, third])
    expect(pool.undeliveredFor(guestB).map((t) => t.trajectoryId)).toEqual([first, second, third])
  })

  it('いなくなった端末は、すべての配信先から消す（T-7）', () => {
    const pool = createPool()
    const [first, second] = fill(pool, 2)
    for (const trajectoryId of [first!, second!]) {
      pool.markDelivered(trajectoryId, guestA)
      pool.markDelivered(trajectoryId, guestB)
    }

    pool.forgetDevice(guestA)
    expect(pool.deliveredTo(first!)).toEqual([guestB])
    expect(pool.deliveredTo(second!)).toEqual([guestB])
  })

  it('再接続した端末の配信状況を、手元の軌跡に合わせ直す', () => {
    const pool = createPool()
    const [first, second, third] = fill(pool, 3)
    pool.markDelivered(first!, guestA)
    pool.markDelivered(second!, guestA)

    // 2 は手元にない（リロードで消えた）が、3 は届いていた
    pool.syncDeliveries(guestA, [first!, third!, id(99)])
    expect(pool.undeliveredFor(guestA).map((t) => t.trajectoryId)).toEqual([second])

    // リロードして手元が空
    pool.syncDeliveries(guestA, [])
    expect(pool.undeliveredFor(guestA)).toHaveLength(3)
  })
})

describe('TrajectoryPool の取り出しと準備中（T-4, T-5, T-9）', () => {
  it('空なら準備中', () => {
    const pool = createPool()

    expect(pool.isReady(two, [])).toBe(false)
    expect(pool.take(two, [])).toBeNull()
  })

  it('オンラインのゲストがいなければ（ソロ）、先に入れたものから取り出せる', () => {
    const pool = createPool()
    fill(pool, 2)

    expect(pool.isReady(two, [])).toBe(true)
    expect(pool.take(two, [])?.trajectoryId).toBe(1)
    expect(pool.take(two, [])?.trajectoryId).toBe(2)
    expect(pool.take(two, [])).toBeNull()
  })

  it('オンラインの全ゲストが受け取り済みの軌跡だけを、先に入れたものから取り出す', () => {
    const pool = createPool()
    const [first, second, third] = fill(pool, 3)
    pool.markDelivered(first!, guestA)
    pool.markDelivered(second!, guestA)
    pool.markDelivered(second!, guestB)
    pool.markDelivered(third!, guestA)
    pool.markDelivered(third!, guestB)

    expect(pool.take(two, [guestA, guestB])?.trajectoryId).toBe(second)
    expect(pool.take(two, [guestA, guestB])?.trajectoryId).toBe(third)
    expect(pool.isReady(two, [guestA, guestB])).toBe(false)
  })

  it('一部のゲストにしか届いていなければ準備中', () => {
    const pool = createPool()
    const [first] = fill(pool, 1)
    pool.markDelivered(first!, guestA)

    expect(pool.isReady(two, [guestA, guestB])).toBe(false)
    pool.markDelivered(first!, guestB)
    expect(pool.isReady(two, [guestA, guestB])).toBe(true)
  })

  it('オフラインのゲストは数えない。戻ってきたら、受け取るまで準備中', () => {
    const pool = createPool()
    const [first] = fill(pool, 1)
    pool.markDelivered(first!, guestA)

    expect(pool.isReady(two, [guestA])).toBe(true)
    expect(pool.isReady(two, [guestA, guestC])).toBe(false)
  })

  it('取り出した軌跡はプールから消え、補充が必要になる（T-4）', () => {
    const pool = createPool()
    const [first] = fill(pool, 3)

    pool.take(two, [])
    expect(pool.trajectories.map((t) => t.trajectoryId)).not.toContain(first)
    expect(pool.deliveredTo(first!)).toBeNull()
    expect(pool.needsMore()).toBe(true)
  })

  it('ダイス数がプールと違えば取り出せない（T-3）', () => {
    const pool = createPool()
    fill(pool, 1)

    expect(pool.isReady(three, [])).toBe(false)
    expect(pool.take(three, [])).toBeNull()
    expect(pool.trajectories).toHaveLength(1)
  })
})
