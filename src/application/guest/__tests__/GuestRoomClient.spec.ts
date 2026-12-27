import { describe, expect, it } from 'vitest'
import { guest, hostDevice, primaryOf } from '../../../domain/room/__tests__/fixtures'
import type { DeviceId } from '../../../domain/shared/DeviceId'
import { FormatVersion } from '../../../domain/shared/FormatVersion'
import { StateHash } from '../../../domain/shared/StateHash'
import {
  type HostContext,
  formatVersion,
  poolTrajectories,
  setupHost,
} from '../../host/__tests__/fixtures'
import { type GuestStatus, GuestRoomClient } from '../GuestRoomClient'
import type { EventMessage } from '../../protocol/messages'
import { RoomReplica } from '../RoomReplica'
import { InterceptingTransport, once } from './InterceptingTransport'

const guestA = guest(0xa)
const guestB = guest(0xb)
const tamperedHash = StateHash.of('0000000000000000')

/** 送ったものがすべて届き、そのあとの非同期の続きも終わるまで待つ。 */
async function settle(ctx: HostContext): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await ctx.network.flush()
  }
}

async function startGuest(
  ctx: HostContext,
  deviceId: DeviceId,
  name: string,
  options: { replica?: RoomReplica; formatVersion?: FormatVersion } = {},
) {
  const transport = new InterceptingTransport(ctx.network.createGuest())
  const statuses: GuestStatus[] = []
  const events: string[] = []
  const diagnostics: string[] = []
  const readiness: boolean[] = []
  const trajectories: ArrayBuffer[] = []
  const client = new GuestRoomClient({
    transport,
    deviceId,
    name: () => name,
    formatVersion: options.formatVersion ?? formatVersion,
    replica: options.replica,
    onTrajectory: (payload) => trajectories.push(payload),
  })
  client.subscribe({
    status: (status) => statuses.push(status),
    events: (messages) => events.push(...messages.map((m) => m.event.type)),
    diagnostic: (message) => diagnostics.push(message),
    readiness: (ready) => readiness.push(ready),
  })
  await client.start()
  await settle(ctx)

  return { client, transport, statuses, events, diagnostics, readiness, trajectories }
}

/** 複製がホストと一致する。 */
function expectInSync(ctx: HostContext, client: GuestRoomClient): void {
  expect(client.replica.room).toEqual(ctx.host.roomState)
  expect(client.replica.history).toEqual(ctx.host.historyState)
  expect(client.replica.hashes).toEqual(ctx.host.hashes)
}

/** 軌跡を3件貯め、ゲスト全員が受け取ったことにする。 */
async function readyToRoll(ctx: HostContext, clients: GuestRoomClient[]): Promise<void> {
  const ids = poolTrajectories(ctx, 3)
  for (const client of clients) {
    for (const trajectoryId of ids) {
      client.acknowledgeTrajectory({ hostSessionId: ctx.pool.hostSessionId, trajectoryId })
    }
  }
  await settle(ctx)
}

describe('参加', () => {
  it('つながると参加し、状態全体で複製を作る', async () => {
    const ctx = setupHost()

    const { client, statuses } = await startGuest(ctx, guestA, 'はなこ')

    expect(statuses.map((s) => s.kind)).toEqual(['connecting', 'joined'])
    expect(client.status).toEqual({ kind: 'joined' })
    expectInSync(ctx, client)
  })

  it('拒否されたら、接続を閉じてゲストをやめる', async () => {
    const ctx = setupHost()

    const { client } = await startGuest(ctx, guestA, 'はなこ', {
      formatVersion: FormatVersion.of(2),
    })

    expect(client.status).toEqual({
      kind: 'ended',
      reason: 'rejected',
      rejectCode: 'FORMAT_MISMATCH',
    })
  })
})

describe('イベントとコマンド', () => {
  it('ホストのイベントを当てはめ、ホストと同じ状態になる', async () => {
    const ctx = setupHost()
    const { client, events } = await startGuest(ctx, guestA, 'はなこ')

    ctx.host.addPlayer()
    ctx.host.changeHistoryVisibility('afterGame')
    await settle(ctx)

    expect(events).toEqual(['PlayerAdded', 'HistoryVisibilityChanged'])
    expectInSync(ctx, client)
  })

  it('自分の操作はコマンドで送り、受け付けられたらイベントで反映される', async () => {
    const ctx = setupHost()
    const { client } = await startGuest(ctx, guestA, 'はなこ')

    expect(await client.addPlayer()).toEqual({ ok: true })
    await settle(ctx)

    expect(client.replica.room?.players.map((p) => p.name)).toEqual([
      'たろう',
      'はなこ',
      'はなこ(2)',
    ])
    expectInSync(ctx, client)
  })

  it('拒否されたら、理由のコードが返る', async () => {
    const ctx = setupHost()
    const { client } = await startGuest(ctx, guestA, 'はなこ')

    expect(await client.endTurn(primaryOf(ctx.room, guestA).playerId)).toEqual({
      ok: false,
      reason: 'GAME_NOT_STARTED',
    })
  })

  it('ロール: 準備ができたら振れ、全員の履歴がホストと一致する', async () => {
    const ctx = setupHost()
    const hanako = await startGuest(ctx, guestA, 'はなこ')
    const jiro = await startGuest(ctx, guestB, 'じろう')
    await readyToRoll(ctx, [hanako.client, jiro.client])
    expect(hanako.client.replica.ready).toBe(true)
    expect(hanako.readiness.at(-1)).toBe(true)

    ctx.host.startGame()
    ctx.host.skipTurn()
    expect(await hanako.client.requestRoll(primaryOf(ctx.room, guestA).playerId)).toEqual({
      ok: true,
    })
    await settle(ctx)

    expect(jiro.events).toContain('DiceRolled')
    expectInSync(ctx, hanako.client)
    expectInSync(ctx, jiro.client)
  })

  it('軌跡のバイナリは、軌跡の受信の部品に渡す', async () => {
    const ctx = setupHost()
    const { transport, trajectories } = await startGuest(ctx, guestA, 'はなこ')

    ctx.transport.send(transport.inner.connectionId!, 'trajectory', new Uint8Array([9]).buffer)
    await settle(ctx)

    expect(trajectories.map((buffer) => [...new Uint8Array(buffer)])).toEqual([[9]])
  })
})

describe('参加の応答と、準備中かどうかの行き違い', () => {
  it('hello の応答より先に届いた準備中かどうかは、状態全体より新しいので、そちらを使う', async () => {
    const ctx = setupHost()
    poolTrajectories(ctx, 1)
    const transport = new InterceptingTransport(ctx.network.createGuest())
    // 参加した端末が軌跡を受け取って準備完了になり、その知らせが応答より先に届いた
    transport.beforeHelloReply = () => transport.injectReadiness(true)
    const client = new GuestRoomClient({
      transport,
      deviceId: guestA,
      name: () => 'はなこ',
      formatVersion,
    })

    await client.start()
    await settle(ctx)

    expect(client.status).toEqual({ kind: 'joined' })
    expect(client.replica.ready).toBe(true)
  })
})

describe('取りこぼしと食い違いの回復（07 の 1.1）', () => {
  it('イベントを取りこぼしたら、次のイベントで気づいて差分を取り寄せる', async () => {
    const ctx = setupHost()
    const { client, transport, events } = await startGuest(ctx, guestA, 'はなこ')
    transport.interceptEvent = once<EventMessage>(() => null)

    ctx.host.addPlayer()
    ctx.host.addPlayer()
    await settle(ctx)

    expect(events).toEqual(['PlayerAdded', 'PlayerAdded'])
    expectInSync(ctx, client)
  })

  it('ハッシュが食い違ったら、全量を読み込み直す', async () => {
    const ctx = setupHost()
    const { client, transport, diagnostics } = await startGuest(ctx, guestA, 'はなこ')
    transport.interceptEvent = once((message) => ({
      ...message,
      hashes: { ...message.hashes, stateHash: tamperedHash },
    }))

    ctx.host.addPlayer()
    await settle(ctx)
    ctx.host.addPlayer()
    await settle(ctx)

    expect(diagnostics).toHaveLength(1)
    expectInSync(ctx, client)
  })

  it('ハートビートで、取りこぼし（version が進んでいる）と食い違い（ハッシュが違う）に気づく', async () => {
    const ctx = setupHost()
    const { client, transport, diagnostics } = await startGuest(ctx, guestA, 'はなこ')

    transport.interceptEvent = once<EventMessage>(() => null)
    ctx.host.addPlayer()
    ctx.host.sendHeartbeat()
    await settle(ctx)
    expectInSync(ctx, client)

    transport.interceptHeartbeat = once((message) => ({
      ...message,
      hashes: { ...message.hashes, historyHash: tamperedHash },
    }))
    ctx.host.sendHeartbeat()
    await settle(ctx)
    expect(diagnostics).toEqual(['ハートビートのハッシュが食い違った'])
    expectInSync(ctx, client)
  })
})

describe('ホストとの接続の切断と復帰（04 の 1.1）', () => {
  it('切れたらホスト接続待ちになり、戻ったら参加し直してホストと同じ状態になる', async () => {
    const ctx = setupHost()
    const hanako = await startGuest(ctx, guestA, 'はなこ')
    await readyToRoll(ctx, [hanako.client])
    ctx.host.startGame()
    ctx.host.roll(primaryOf(ctx.room, hostDevice).playerId)
    await settle(ctx)

    ctx.network.cut(hanako.transport.inner)
    await settle(ctx)
    expect(hanako.client.status).toEqual({ kind: 'awaitingHost' })

    ctx.host.requestReroll()
    ctx.advance(10_000)
    ctx.host.roll(primaryOf(ctx.room, hostDevice).playerId)
    ctx.network.restore(hanako.transport.inner)
    await settle(ctx)

    expect(hanako.statuses.map((s) => s.kind)).toEqual([
      'connecting',
      'joined',
      'awaitingHost',
      'connecting',
      'joined',
    ])
    expectInSync(ctx, hanako.client)
  })

  it('ホスト接続待ちのモーダルの「退出」: ホストには伝えずにゲストをやめる', async () => {
    const ctx = setupHost()
    const { client, transport } = await startGuest(ctx, guestA, 'はなこ')
    ctx.network.cut(transport.inner)
    await settle(ctx)

    client.abandon()
    await settle(ctx)

    expect(client.status).toEqual({ kind: 'ended', reason: 'left', rejectCode: null })
    expect(ctx.host.roomState.devices.find((d) => d.deviceId === guestA)?.presence).toBe('offline')
  })

  it('リロード: 保存しておいた複製から始め、差分で追いつく', async () => {
    const ctx = setupHost()
    const before = await startGuest(ctx, guestA, 'はなこ')
    await readyToRoll(ctx, [before.client])
    ctx.host.startGame()
    ctx.host.roll(primaryOf(ctx.room, hostDevice).playerId)
    await settle(ctx)
    const saved = new RoomReplica({
      room: before.client.replica.room!,
      history: before.client.replica.history!,
      hostSessionId: before.client.replica.hostSessionId!,
      ready: before.client.replica.ready,
    })
    // ページを閉じた（接続はきれいに閉じられない）
    ctx.network.cut(before.transport.inner)
    ctx.host.endTurn(primaryOf(ctx.room, hostDevice).playerId)
    await settle(ctx)

    const after = await startGuest(ctx, guestA, 'はなこ', { replica: saved })

    expect(after.client.status).toEqual({ kind: 'joined' })
    expectInSync(ctx, after.client)
  })
})

describe('ゲストをやめる', () => {
  it('退出: 受け付けられたら接続を閉じる', async () => {
    const ctx = setupHost()
    const { client } = await startGuest(ctx, guestA, 'はなこ')

    expect(await client.leave()).toEqual({ ok: true })
    await settle(ctx)

    expect(client.status).toEqual({ kind: 'ended', reason: 'left', rejectCode: null })
    expect(ctx.host.roomState.devices.map((d) => d.deviceId)).not.toContain(guestA)
  })

  it('ゲーム中は退出できない（R-20）', async () => {
    const ctx = setupHost()
    const { client } = await startGuest(ctx, guestA, 'はなこ')
    ctx.host.startGame()

    expect(await client.leave()).toEqual({ ok: false, reason: 'GAME_IN_PROGRESS' })
    expect(client.status).toEqual({ kind: 'joined' })
  })

  it('強制退室・ルームの終了を、理由として持つ', async () => {
    const ctx = setupHost()
    const hanako = await startGuest(ctx, guestA, 'はなこ')
    const jiro = await startGuest(ctx, guestB, 'じろう')

    ctx.host.kick(guestA)
    await settle(ctx)
    ctx.host.closeRoom()
    await settle(ctx)

    expect(hanako.client.status).toEqual({ kind: 'ended', reason: 'kicked', rejectCode: null })
    expect(jiro.client.status).toEqual({ kind: 'ended', reason: 'roomClosed', rejectCode: null })
  })
})
