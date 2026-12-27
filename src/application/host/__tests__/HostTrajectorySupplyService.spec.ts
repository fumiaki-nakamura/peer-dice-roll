import { describe, expect, it } from 'vitest'
import { InMemoryTrajectoryCache } from '../../../adapters/trajectory/InMemoryTrajectoryCache'
import { seededRandom } from '../../../domain/outcome/__tests__/fakeRandom'
import { guest, hostDevice, primaryOf } from '../../../domain/room/__tests__/fixtures'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { HostTrajectorySupplyService } from '../HostTrajectorySupplyService'
import { FakeSimulator, fakeHeaders } from './fakeTrajectory'
import { type HostContext, TestGuest, formatVersion, setupHost } from './fixtures'

const guestA = guest(0xa)

function setupSupply(configure: (simulator: FakeSimulator) => void = () => {}) {
  const ctx = setupHost()
  const simulator = new FakeSimulator(formatVersion)
  configure(simulator)
  const cache = new InMemoryTrajectoryCache()
  const diagnostics: string[] = []
  const supply = new HostTrajectorySupplyService({
    host: ctx.host,
    pool: ctx.pool,
    simulator,
    headers: fakeHeaders,
    cache,
    random: seededRandom(1),
    diagnostic: (message) => diagnostics.push(message),
  })

  return { ...ctx, simulator, cache, supply, diagnostics }
}

/** 送ったものがすべて届き、シミュレーションも終わるまで待つ。 */
async function settle(ctx: HostContext & { supply: HostTrajectorySupplyService }): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await ctx.supply.whenIdle()
    await ctx.network.flush()
  }
}

/** 受け取った軌跡のヘッダー。 */
function receivedHeaders(g: TestGuest) {
  return g.messagesOf('trajectory').map((payload) => fakeHeaders.read(payload))
}

describe('軌跡の準備', () => {
  it('プールが満ちるまで作り、軌跡 ID を書き込んで自分のキャッシュに入れる（I-2）', async () => {
    const ctx = setupSupply()

    ctx.supply.start()
    await settle(ctx)

    expect(ctx.pool.trajectories.map((t) => t.trajectoryId)).toEqual([1, 2, 3])
    expect(ctx.cache.idsOf(ctx.pool.hostSessionId)).toEqual([1, 2, 3])
    const payload = ctx.cache.get({
      hostSessionId: ctx.pool.hostSessionId,
      trajectoryId: ctx.pool.trajectories[0]!.trajectoryId,
    })
    expect(fakeHeaders.read(payload!)).toEqual({
      formatVersion,
      hostSessionId: ctx.pool.hostSessionId,
      trajectoryId: 1,
      diceCount: 2,
    })
    // ゲストがいなければ、軌跡があればすぐ振れる
    expect(ctx.host.isReady).toBe(true)
  })

  it('事前選別で捨てた軌跡は飛ばして、作り続ける（T-2）', async () => {
    const ctx = setupSupply((simulator) => simulator.rejected.add(2))

    ctx.supply.start()
    await settle(ctx)

    expect(ctx.simulator.calls).toHaveLength(4)
    expect(ctx.pool.trajectories).toHaveLength(3)
    expect(ctx.diagnostics.filter((m) => m.startsWith('事前選別で捨てた'))).toHaveLength(1)
  })

  it('続けて捨てたら、いったんやめる', async () => {
    const ctx = setupSupply((simulator) => {
      simulator.rejectAll = true
    })

    ctx.supply.start()
    await settle(ctx)

    expect(ctx.simulator.calls).toHaveLength(HostTrajectorySupplyService.MAX_CONSECUTIVE_FAILURES)
    expect(ctx.pool.trajectories).toHaveLength(0)
  })

  it('ロールで使われたら、1件作り足す', async () => {
    const ctx = setupSupply()
    ctx.supply.start()
    await settle(ctx)
    ctx.host.startGame()

    ctx.host.roll(primaryOf(ctx.room, hostDevice).playerId)
    await settle(ctx)

    expect(ctx.pool.trajectories.map((t) => t.trajectoryId)).toEqual([2, 3, 4])
    // 使われた軌跡は、再生の側に任せるので、キャッシュに残っている
    expect(ctx.cache.idsOf(ctx.pool.hostSessionId)).toEqual([1, 2, 3, 4])
  })

  it('ダイス数が変わったら、捨てた軌跡をキャッシュからも消し、新しいダイス数で作り直す（T-1）', async () => {
    const ctx = setupSupply()
    ctx.supply.start()
    await settle(ctx)

    ctx.host.changeDiceSettings({ diceCount: DiceCount.of(3), turnRule: 'ordered' })
    await settle(ctx)

    expect(ctx.pool.trajectories.map((t) => [t.trajectoryId, t.diceCount])).toEqual([
      [4, 3],
      [5, 3],
      [6, 3],
    ])
    expect(ctx.cache.idsOf(ctx.pool.hostSessionId)).toEqual([4, 5, 6])
  })

  it('シミュレーションの間にダイス数が変わったら、その結果は捨てる', async () => {
    const ctx = setupSupply((simulator) => {
      simulator.manual = true
    })
    ctx.supply.start()

    ctx.host.changeDiceSettings({ diceCount: DiceCount.of(3), turnRule: 'ordered' })
    ctx.simulator.manual = false
    ctx.simulator.release()
    await settle(ctx)

    expect(ctx.simulator.calls[0]?.diceCount).toBe(2)
    expect(ctx.pool.trajectories.every((t) => t.diceCount === 3)).toBe(true)
    expect(ctx.cache.idsOf(ctx.pool.hostSessionId)).toHaveLength(3)
  })

  it('やめたら、それ以上作らない', async () => {
    const ctx = setupSupply((simulator) => {
      simulator.manual = true
    })
    ctx.supply.start()

    ctx.supply.stop()
    ctx.simulator.release()
    await settle(ctx)

    expect(ctx.pool.trajectories).toHaveLength(0)
  })
})

describe('事前配信', () => {
  it('後から接続した端末には、プールの軌跡を全部送る。受け取ったら準備完了', async () => {
    const ctx = setupSupply()
    ctx.supply.start()
    await settle(ctx)

    const hanako = new TestGuest(ctx.network)
    await hanako.join(guestA, 'はなこ')
    await settle(ctx)

    expect(receivedHeaders(hanako).map((h) => h?.trajectoryId)).toEqual([1, 2, 3])
    expect(ctx.host.isReady).toBe(false)

    for (const header of receivedHeaders(hanako)) {
      hanako.transport.send('trajectoryAck', {
        hostSessionId: header!.hostSessionId,
        trajectoryId: header!.trajectoryId,
      })
    }
    await settle(ctx)
    expect(ctx.host.isReady).toBe(true)
  })

  it('作った軌跡は、オンラインのゲストに送る', async () => {
    const ctx = setupSupply((simulator) => {
      simulator.manual = true
    })
    const hanako = new TestGuest(ctx.network)
    await hanako.join(guestA, 'はなこ')
    ctx.supply.start()

    ctx.simulator.manual = false
    ctx.simulator.release()
    await settle(ctx)

    expect(receivedHeaders(hanako).map((h) => h?.trajectoryId)).toEqual([1, 2, 3])
  })

  it('オフラインの端末には送らず、戻ってきたら、手元にない軌跡を送り直す', async () => {
    const ctx = setupSupply()
    const hanako = new TestGuest(ctx.network)
    await hanako.join(guestA, 'はなこ')
    ctx.network.cut(hanako.transport)
    await ctx.network.flush()

    ctx.supply.start()
    await settle(ctx)
    expect(receivedHeaders(hanako)).toEqual([])

    ctx.network.restore(hanako.transport)
    await hanako.transport.request('hello', {
      deviceId: guestA,
      name: 'はなこ',
      formatVersion,
      lastVersion: hanako.room!.version,
      historyCursor: null,
      cachedTrajectories: null,
    })
    await settle(ctx)

    expect(receivedHeaders(hanako).map((h) => h?.trajectoryId)).toEqual([1, 2, 3])
  })
})
