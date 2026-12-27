import { describe, expect, it, vi } from 'vitest'
import { RollHistory } from '../../../domain/history/RollHistory'
import { BagMethod } from '../../../domain/outcome/OutcomeMethod'
import {
  guest,
  hostDevice,
  name,
  openRoom,
  playerIdGenerator,
  primaryOf,
} from '../../../domain/room/__tests__/fixtures'
import { Room } from '../../../domain/room/Room'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { expectDomainError } from '../../../domain/shared/__tests__/expectDomainError'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { FormatVersion } from '../../../domain/shared/FormatVersion'
import { HostRoomService } from '../HostRoomService'
import { TestGuest, poolTrajectories, setupHost } from './fixtures'

const guestA = guest(0xa)
const guestB = guest(0xb)

/** ホストと、参加済みのゲスト（はなこ・じろう）。 */
async function roomWithGuests() {
  const ctx = setupHost()
  const hanako = new TestGuest(ctx.network)
  const jiro = new TestGuest(ctx.network)
  await hanako.join(guestA, 'はなこ')
  await jiro.join(guestB, 'じろう')
  await ctx.network.flush()

  return { ...ctx, hanako, jiro }
}

describe('参加（hello）', () => {
  it('受け入れて状態全体を返し、ほかのゲストには DeviceJoined を配る', async () => {
    const ctx = setupHost()
    const hanako = new TestGuest(ctx.network)
    await hanako.join(guestA, 'はなこ')
    const jiro = new TestGuest(ctx.network)

    const reply = await jiro.join(guestB, ' じろう ')
    await ctx.network.flush()

    expect(reply).toEqual({
      ok: true,
      snapshot: {
        hostSessionId: HostSessionId.of(7),
        room: ctx.host.roomState,
        history: { full: true, state: ctx.host.historyState },
        hashes: ctx.host.hashes,
        ready: false,
      },
    })
    expect(ctx.host.roomState.players.map((p) => p.name)).toEqual(['たろう', 'はなこ', 'じろう'])
    expect(hanako.eventTypes()).toEqual(['DeviceJoined'])
    expect(jiro.eventTypes()).toEqual([])
  })

  it('データ形式の版が違えば FORMAT_MISMATCH', async () => {
    const ctx = setupHost()
    const reply = await new TestGuest(ctx.network).join(guestA, 'はなこ', {
      formatVersion: FormatVersion.of(2),
    })

    expect(reply).toEqual({ ok: false, reason: 'FORMAT_MISMATCH' })
  })

  it('名前が不正なら INVALID_NAME', async () => {
    const ctx = setupHost()

    expect(await new TestGuest(ctx.network).join(guestA, '  ')).toEqual({
      ok: false,
      reason: 'INVALID_NAME',
    })
  })

  it('ゲーム中に知らない端末は GAME_IN_PROGRESS', async () => {
    const ctx = setupHost()
    ctx.host.startGame()

    expect(await new TestGuest(ctx.network).join(guestA, 'はなこ')).toEqual({
      ok: false,
      reason: 'GAME_IN_PROGRESS',
    })
  })

  it('満員なら ROOM_FULL', async () => {
    const ctx = setupHost()
    for (let n = 0; n < 9; n++) {
      ctx.host.addPlayer()
    }

    expect(await new TestGuest(ctx.network).join(guestA, 'はなこ')).toEqual({
      ok: false,
      reason: 'ROOM_FULL',
    })
  })

  it('同じ端末が別の接続で参加し直したら、古い接続を閉じる', async () => {
    const ctx = setupHost()
    const first = new TestGuest(ctx.network)
    await first.join(guestA, 'はなこ')

    const second = new TestGuest(ctx.network)
    expect((await second.join(guestA, 'はなこ')).ok).toBe(true)
    await ctx.network.flush()

    expect(first.statuses).toEqual(['connected', 'closed'])
    expect(ctx.host.roomState.devices).toHaveLength(2)
  })
})

describe('ゲストのコマンド', () => {
  it('受け付けたら、送った端末を含む全員にイベントを配る。ハッシュは複製と一致する', async () => {
    const { network, host, hanako, jiro } = await roomWithGuests()
    const listener = vi.fn()
    host.subscribe({ events: listener })

    expect(await hanako.transport.request('command', { type: 'AddPlayer' })).toEqual({ ok: true })
    await network.flush()

    // はなこは先に参加したので、じろうの参加（DeviceJoined）も受け取っている
    expect(hanako.eventTypes()).toEqual(['DeviceJoined', 'PlayerAdded'])
    expect(jiro.eventTypes()).toEqual(['PlayerAdded'])
    expect(hanako.room).toEqual(host.roomState)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('参加していない接続からのコマンドは NOT_JOINED', async () => {
    const ctx = setupHost()
    const stranger = new TestGuest(ctx.network)
    await stranger.transport.connect()

    expect(await stranger.transport.request('command', { type: 'AddPlayer' })).toEqual({
      ok: false,
      reason: 'NOT_JOINED',
    })
  })

  it('規則に反すれば、拒否理由のコードで応える', async () => {
    const { room, hanako } = await roomWithGuests()
    const own = primaryOf(room, guestA).playerId

    expect(
      await hanako.transport.request('command', { type: 'RemovePlayer', playerId: own }),
    ).toEqual({ ok: false, reason: 'FORBIDDEN' })
    expect(
      await hanako.transport.request('command', { type: 'Rename', playerId: own, name: '' }),
    ).toEqual({ ok: false, reason: 'INVALID_NAME' })
    expect(await hanako.transport.request('command', { type: 'EndTurn', playerId: own })).toEqual({
      ok: false,
      reason: 'GAME_NOT_STARTED',
    })
  })

  it('退出（Leave）すると、ほかの端末に DeviceLeft を配る', async () => {
    const { network, host, hanako, jiro } = await roomWithGuests()

    expect(await hanako.transport.request('command', { type: 'Leave' })).toEqual({ ok: true })
    await network.flush()

    expect(jiro.eventTypes()).toEqual(['DeviceLeft'])
    expect(host.roomState.devices.map((d) => d.deviceId)).not.toContain(guestA)
  })
})

describe('ロールと準備中（T-9）', () => {
  it('全ゲストが軌跡を受け取るまで準備中。受け取ったら全員に readiness を知らせる', async () => {
    const ctx = await roomWithGuests()
    const readiness = vi.fn()
    ctx.host.subscribe({ readiness })
    const [first] = poolTrajectories(ctx, 1)
    expect(ctx.host.isReady).toBe(false)

    ctx.hanako.transport.send('trajectoryAck', {
      hostSessionId: ctx.pool.hostSessionId,
      trajectoryId: first!,
    })
    await ctx.network.flush()
    expect(ctx.host.isReady).toBe(false)

    ctx.jiro.transport.send('trajectoryAck', {
      hostSessionId: ctx.pool.hostSessionId,
      trajectoryId: first!,
    })
    await ctx.network.flush()
    expect(ctx.host.isReady).toBe(true)
    expect(readiness).toHaveBeenCalledWith(true)
    expect(ctx.hanako.messagesOf('readiness')).toEqual([{ ready: true }])
  })

  it('別のホストのセッションの受信確認は無視する', async () => {
    const ctx = await roomWithGuests()
    const [first] = poolTrajectories(ctx, 1)

    for (const g of [ctx.hanako, ctx.jiro]) {
      g.transport.send('trajectoryAck', {
        hostSessionId: HostSessionId.of(8),
        trajectoryId: first!,
      })
    }
    await ctx.network.flush()

    expect(ctx.host.isReady).toBe(false)
  })

  it('ゲストのロール要求で振り、DiceRolled を全員に配る。履歴のハッシュも複製と一致する', async () => {
    const ctx = await roomWithGuests()
    const ids = poolTrajectories(ctx, 3)
    for (const g of [ctx.hanako, ctx.jiro]) {
      for (const trajectoryId of ids) {
        g.transport.send('trajectoryAck', { hostSessionId: ctx.pool.hostSessionId, trajectoryId })
      }
    }
    await ctx.network.flush()
    ctx.host.startGame()
    ctx.host.roll(primaryOf(ctx.room, hostDevice).playerId)
    ctx.host.endTurn(primaryOf(ctx.room, hostDevice).playerId)
    ctx.advance(10_000)

    const hanakoId = primaryOf(ctx.room, guestA).playerId
    expect(
      await ctx.hanako.transport.request('command', { type: 'RequestRoll', playerId: hanakoId }),
    ).toEqual({ ok: true })
    await ctx.network.flush()

    expect(ctx.jiro.eventTypes().filter((type) => type === 'DiceRolled')).toHaveLength(2)
    expect(ctx.jiro.history).toEqual(ctx.host.historyState)
    expect(RollHistory.headHash(ctx.jiro.history!)).toBe(ctx.host.hashes.historyHash)
    expect(ctx.pool.trajectories).toHaveLength(1)
  })

  it('ロール中・準備中・手番でないときは、拒否理由のコードで応える', async () => {
    const ctx = await roomWithGuests()
    ctx.host.startGame()
    const hanakoId = primaryOf(ctx.room, guestA).playerId

    expect(
      await ctx.hanako.transport.request('command', { type: 'RequestRoll', playerId: hanakoId }),
    ).toEqual({ ok: false, reason: 'NOT_YOUR_TURN' })
    expectDomainError(() => ctx.host.roll(primaryOf(ctx.room, hostDevice).playerId), 'NOT_READY')
  })
})

describe('切断と再接続', () => {
  it('回線が切れたらオフラインにして、ほかの端末に知らせる', async () => {
    const { network, host, hanako, jiro } = await roomWithGuests()

    network.cut(hanako.transport)
    await network.flush()

    expect(jiro.eventTypes()).toEqual(['PresenceChanged'])
    expect(host.roomState.devices.find((d) => d.deviceId === guestA)?.presence).toBe('offline')
    expect(host.onlineGuests()).toEqual([guestB])
  })

  it('戻ってきたら復帰として扱う。手元の履歴が一致していれば差分だけを返す', async () => {
    const ctx = await roomWithGuests()
    const ids = poolTrajectories(ctx, 3)
    for (const g of [ctx.hanako, ctx.jiro]) {
      for (const trajectoryId of ids) {
        g.transport.send('trajectoryAck', { hostSessionId: ctx.pool.hostSessionId, trajectoryId })
      }
    }
    await ctx.network.flush()
    ctx.host.startGame()
    const taro = primaryOf(ctx.room, hostDevice).playerId
    ctx.host.roll(taro)
    await ctx.network.flush()
    const cursorRecord = ctx.host.historyState.records.at(-1)!

    ctx.network.cut(ctx.hanako.transport)
    await ctx.network.flush()
    ctx.host.requestReroll()
    ctx.advance(10_000)
    ctx.host.roll(taro)
    await ctx.network.flush()

    ctx.network.restore(ctx.hanako.transport)
    const reply = await ctx.hanako.transport.request('hello', {
      deviceId: guestA,
      name: 'はなこ',
      formatVersion: FormatVersion.of(1),
      lastVersion: ctx.hanako.room!.version,
      historyCursor: { sequenceNo: cursorRecord.sequenceNo, chainHash: cursorRecord.chainHash },
      cachedTrajectories: { hostSessionId: ctx.pool.hostSessionId, trajectoryIds: [] },
    })
    await ctx.network.flush()

    expect(reply.ok && reply.snapshot.history).toEqual({
      full: false,
      afterSequenceNo: 1,
      records: ctx.host.historyState.records.slice(1),
    })
    expect(ctx.jiro.eventTypes().at(-1)).toBe('DeviceRejoined')
    expect(ctx.host.roomState.devices.find((d) => d.deviceId === guestA)?.presence).toBe('online')
    // 手元に軌跡がないので、準備中に戻る
    expect(ctx.host.isReady).toBe(false)
  })

  it('手元の履歴が一致しなければ全量を返す', async () => {
    const ctx = await roomWithGuests()
    const reply = await new TestGuest(ctx.network).join(guestA, 'はなこ', {
      historyCursor: { sequenceNo: 1, chainHash: ctx.host.hashes.historyHash },
    })

    expect(reply.ok && reply.snapshot.history.full).toBe(true)
  })

  it('ホストのリロード: 保存した状態のオンラインのゲストは、つながるまでオフラインにする', () => {
    const lobby = openRoom({ hostName: 'たろう' })
    lobby.join(guestA, name('はなこ'))
    const restored = Room.restore(lobby.state, playerIdGenerator(100))

    const { host } = setupHost({ room: restored })

    expect(host.roomState.devices.find((d) => d.deviceId === guestA)?.presence).toBe('offline')
    expect(host.roomState.version).toBe(lobby.state.version + 1)
  })
})

describe('取りこぼしの回復（07 の 1.1）', () => {
  it('catchUp: 指定した version より後のイベントを返す', async () => {
    const { host, hanako } = await roomWithGuests()
    const since = host.roomState.version
    host.addPlayer()
    host.addPlayer()

    const reply = await hanako.transport.request('catchUp', { sinceVersion: since })

    expect(reply.full === false && reply.events.map((m) => m.version)).toEqual([
      since + 1,
      since + 2,
    ])
  })

  it('catchUp: 手元が最新なら空。古すぎれば全量', async () => {
    const { host, room, hanako } = await roomWithGuests()
    expect(
      await hanako.transport.request('catchUp', { sinceVersion: host.roomState.version }),
    ).toEqual({
      full: false,
      events: [],
    })

    const taro = primaryOf(room, hostDevice).playerId
    for (let n = 0; n <= HostRoomService.RECENT_EVENTS; n++) {
      host.rename(taro, n % 2 === 0 ? 'たろう2' : 'たろう')
    }

    expect((await hanako.transport.request('catchUp', { sinceVersion: 0 })).full).toBe(true)
  })

  it('fullResync: 状態全体と全履歴を返す', async () => {
    const { host, hanako } = await roomWithGuests()

    expect(
      await hanako.transport.request('fullResync', {
        reason: 'HASH_MISMATCH',
        hashes: host.hashes,
      }),
    ).toMatchObject({ room: host.roomState, history: { full: true }, hashes: host.hashes })
  })

  it('ハートビートで、今の version とハッシュを全員に送る', async () => {
    const { network, host, hanako, jiro } = await roomWithGuests()

    host.sendHeartbeat()
    await network.flush()

    for (const g of [hanako, jiro]) {
      expect(g.messagesOf('heartbeat')).toEqual([
        { version: host.roomState.version, hashes: host.hashes, ready: false },
      ])
    }
  })
})

describe('強制退室とルームの終了', () => {
  it('強制退室: 本人には通知してから接続を閉じ、ほかの端末には DeviceLeft を配る', async () => {
    const { network, host, hanako, jiro } = await roomWithGuests()

    host.kick(guestA)
    await network.flush()

    expect(hanako.messagesOf('notice')).toEqual([{ notice: 'kicked' }])
    expect(hanako.statuses.at(-1)).toBe('closed')
    expect(jiro.eventTypes()).toEqual(['DeviceLeft'])
  })

  it('ルームを閉じる: 全員に通知して接続を閉じる', async () => {
    const { network, host, hanako, jiro } = await roomWithGuests()

    host.closeRoom()
    await network.flush()

    for (const g of [hanako, jiro]) {
      expect(g.messagesOf('notice')).toEqual([{ notice: 'roomClosed' }])
      expect(g.statuses.at(-1)).toBe('closed')
    }
  })
})

describe('ホストの設定の操作', () => {
  it('ダイス数を変えると、プールの軌跡を捨てる（T-1）', () => {
    const ctx = setupHost()
    poolTrajectories(ctx, 2)

    ctx.host.changeDiceSettings({ diceCount: DiceCount.of(3), turnRule: 'ordered' })

    expect(ctx.pool.diceCount).toBe(3)
    expect(ctx.pool.trajectories).toHaveLength(0)
  })

  it('出目方式で振れないダイス数は選べない（O-1, UC-13）', () => {
    const { host } = setupHost()
    host.changeOutcomeMethod(BagMethod.create())

    expectDomainError(
      () => host.changeDiceSettings({ diceCount: DiceCount.of(5), turnRule: 'ordered' }),
      'BAG_DICE_LIMIT',
    )
  })

  it('出目方式は、いまのダイス数で振れるものだけ。ゲーム中は変えられない（R-25）', () => {
    const { host } = setupHost()
    host.changeDiceSettings({ diceCount: DiceCount.of(5), turnRule: 'ordered' })
    expectDomainError(() => host.changeOutcomeMethod(BagMethod.create()), 'BAG_DICE_LIMIT')

    host.changeDiceSettings({ diceCount: DiceCount.of(2), turnRule: 'ordered' })
    host.startGame()
    expectDomainError(() => host.changeOutcomeMethod(BagMethod.create()), 'GAME_IN_PROGRESS')
  })

  it('出目方式を変えたら、種類だけを全員に知らせる（Q-15）。パラメータだけの変更は知らせない', () => {
    const { host, generator } = setupHost()
    const events: string[] = []
    host.subscribe({ events: (messages) => events.push(...messages.map((m) => m.event.type)) })

    host.changeOutcomeMethod(BagMethod.create({ setCount: 2 }))
    host.changeOutcomeMethod(BagMethod.create({ setCount: 3 }))

    expect(events).toEqual(['OutcomeMethodChanged'])
    expect(host.roomState.outcomeMethodKind).toBe('bag')
    expect(generator.method).toEqual(BagMethod.create({ setCount: 3 }))
  })
})
