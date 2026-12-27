import { describe, expect, it } from 'vitest'
import type { LocalGuestTransport } from '../../adapters/local/LocalTransport'
import { InMemoryTrajectoryCache } from '../../adapters/trajectory/InMemoryTrajectoryCache'
import { seededRandom } from '../../domain/outcome/__tests__/fakeRandom'
import { guest, hostDevice } from '../../domain/room/__tests__/fixtures'
import { DiceCount } from '../../domain/shared/DiceCount'
import type { DeviceId } from '../../domain/shared/DeviceId'
import type { PlayerId } from '../../domain/shared/PlayerId'
import { expectDomainError } from '../../domain/shared/__tests__/expectDomainError'
import { createGuestSession } from '../guest/createGuestSession'
import type { GuestRoomClient } from '../guest/GuestRoomClient'
import { HostTrajectorySupplyService } from '../host/HostTrajectorySupplyService'
import { FakeSimulator, fakeHeaders } from '../host/__tests__/fakeTrajectory'
import { type HostContext, formatVersion, setupHost } from '../host/__tests__/fixtures'

/*
 * 結合テスト（07 のテスト方針）: ホスト1台とゲスト3台を同じプロセスで動かす。
 * 通信は LocalTransport（値を複製し、スキーマで確かめる）、物理シミュレーションは偽物。
 */

type Room = HostContext & { supply: HostTrajectorySupplyService }

type Device = {
  deviceId: DeviceId
  client: GuestRoomClient
  transport: LocalGuestTransport
  cache: InMemoryTrajectoryCache
  /** DiceRolled を受け取った時点で、手元のキャッシュになかった軌跡（準備中の仕組みが正しければ空）。 */
  missingAtRoll: number[]
}

function openRoom(): Room {
  const ctx = setupHost()
  const supply = new HostTrajectorySupplyService({
    host: ctx.host,
    pool: ctx.pool,
    simulator: new FakeSimulator(formatVersion),
    headers: fakeHeaders,
    cache: new InMemoryTrajectoryCache(),
    random: seededRandom(1),
  })
  supply.start()

  return { ...ctx, supply }
}

async function settle(room: Room): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await room.supply.whenIdle()
    await room.network.flush()
  }
}

async function join(room: Room, deviceId: DeviceId, name: string): Promise<Device> {
  const transport = room.network.createGuest()
  const cache = new InMemoryTrajectoryCache()
  const { client } = createGuestSession({
    transport,
    deviceId,
    name: () => name,
    formatVersion,
    cache,
    headers: fakeHeaders,
  })
  const device: Device = { deviceId, client, transport, cache, missingAtRoll: [] }
  client.subscribe({
    events: (messages) => {
      for (const { event } of messages) {
        if (event.type === 'DiceRolled' && cache.get(event.record.trajectory) === null) {
          device.missingAtRoll.push(event.record.trajectory.trajectoryId)
        }
      }
    },
  })
  await client.start()
  await settle(room)

  return device
}

/** 全ゲストの複製（ルーム・履歴・ハッシュ・準備中かどうか）がホストと一致する。 */
function expectAllInSync(room: Room, devices: readonly Device[]): void {
  for (const device of devices) {
    expect(device.client.status).toEqual({ kind: 'joined' })
    expect(device.client.replica.room).toEqual(room.host.roomState)
    expect(device.client.replica.history).toEqual(room.host.historyState)
    expect(device.client.replica.hashes).toEqual(room.host.hashes)
    expect(device.client.replica.ready).toBe(room.host.isReady)
  }
}

/** 手番プレイヤーの端末から振って手番を終える（ホストなら端末内の呼び出し、ゲストならコマンド）。 */
async function playTurn(room: Room, devices: readonly Device[]): Promise<PlayerId> {
  const { turn, players } = room.host.roomState
  const playerId = turn!.currentPlayerId
  const owner = players.find((player) => player.playerId === playerId)!.deviceId

  if (owner === hostDevice) {
    room.host.roll(playerId)
    room.host.endTurn(playerId)
  } else {
    const device = devices.find((d) => d.deviceId === owner)!
    expect(await device.client.requestRoll(playerId)).toEqual({ ok: true })
    expect(await device.client.endTurn(playerId)).toEqual({ ok: true })
  }
  room.advance(10_000)
  await settle(room)

  return playerId
}

describe('ホスト1台とゲスト3台', () => {
  it('参加・事前配信・後からの接続・1台複数人・順番制のロール・再接続', async () => {
    const room = openRoom()
    await settle(room)
    const hanako = await join(room, guest(0xa), 'はなこ')
    const jiro = await join(room, guest(0xb), 'じろう')

    // 事前配信: 全員が受け取るまでは準備中で、受け取ったら振れる（T-9）
    expect(room.host.isReady).toBe(true)
    for (const device of [hanako, jiro]) {
      expect(device.cache.idsOf(room.pool.hostSessionId)).toEqual([1, 2, 3])
    }

    // 後から接続した端末にも、プールの軌跡を全部送る（Q-43）
    const saburo = await join(room, guest(0xc), 'さぶろう')
    const devices = [hanako, jiro, saburo]
    expect(saburo.cache.idsOf(room.pool.hostSessionId)).toEqual([1, 2, 3])
    expectAllInSync(room, devices)

    // 1台複数人: ホストとゲストがプレイヤーを複製する
    room.host.addPlayer()
    expect(await hanako.client.addPlayer()).toEqual({ ok: true })
    await settle(room)
    expect(room.host.roomState.players.map((p) => p.name)).toEqual([
      'たろう',
      'はなこ',
      'じろう',
      'さぶろう',
      'たろう(2)',
      'はなこ(2)',
    ])

    // 順番制で1周する
    room.host.startGame()
    await settle(room)
    const firstRound: PlayerId[] = []
    for (let i = 0; i < 6; i++) {
      firstRound.push(await playTurn(room, devices))
    }
    expect(firstRound).toEqual(room.host.roomState.players.map((p) => p.playerId))
    expect(room.host.roomState.turn?.round).toBe(2)

    // じろうの回線が切れる。オフラインの端末は数えないので、振り続けられる
    room.network.cut(jiro.transport)
    await settle(room)
    expect(jiro.client.status).toEqual({ kind: 'awaitingHost' })
    await playTurn(room, devices) // たろう
    await playTurn(room, devices) // はなこ
    room.host.skipTurn() // じろうはオフラインなので、ホストが飛ばす
    await settle(room)
    await playTurn(room, devices) // さぶろう

    // 戻ってきたら、状態全体と足りない軌跡を受け取り、準備中が解ける
    room.network.restore(jiro.transport)
    await settle(room)
    expect(room.host.isReady).toBe(true)
    expect(jiro.cache.idsOf(room.pool.hostSessionId)).toEqual(
      expect.arrayContaining(room.pool.trajectories.map((t) => t.trajectoryId)),
    )

    await playTurn(room, devices) // たろう(2)
    await playTurn(room, devices) // はなこ(2)
    await playTurn(room, devices) // たろう（3周目）

    expectAllInSync(room, devices)
    expect(room.host.historyState.records).toHaveLength(6 + 5 + 1)
    // DiceRolled を受け取った時点で、どの端末も軌跡を持っていた（09 の4）
    for (const device of devices) {
      expect(device.missingAtRoll).toEqual([])
    }
  })

  it('ダイス数を変えると、ゲストのキャッシュも新しいダイス数の軌跡に入れ替わる', async () => {
    const room = openRoom()
    const hanako = await join(room, guest(0xa), 'はなこ')

    room.host.changeDiceSettings({ diceCount: DiceCount.of(3), turnRule: 'ordered' })
    await settle(room)

    const cached = hanako.cache
      .idsOf(room.pool.hostSessionId)
      .map((trajectoryId) =>
        fakeHeaders.read(
          hanako.cache.get({ hostSessionId: room.pool.hostSessionId, trajectoryId })!,
        ),
      )
    expect(cached.map((header) => header?.diceCount)).toEqual([3, 3, 3])
    expect(room.host.isReady).toBe(true)
    expectAllInSync(room, [hanako])
  })

  it('フリー: 複製したプレイヤーを選んで振る（UC-30）', async () => {
    const room = openRoom()
    const hanako = await join(room, guest(0xa), 'はなこ')
    expect(await hanako.client.addPlayer()).toEqual({ ok: true })
    room.host.changeDiceSettings({ diceCount: DiceCount.of(2), turnRule: 'free' })
    room.host.startGame()
    await settle(room)
    const [, hanakoId, hanako2Id] = room.host.roomState.players.map((p) => p.playerId)

    expect(await hanako.client.requestRoll(hanako2Id!)).toEqual({ ok: true })
    room.advance(10_000)
    await settle(room)
    expect(await hanako.client.requestRoll(hanakoId!)).toEqual({ ok: true })
    await settle(room)
    // ロール中は、ほかの端末も振れない（R-26）
    expectDomainError(
      () => room.host.roll(room.host.roomState.players[0]!.playerId),
      'ROLL_IN_PROGRESS',
    )

    expect(room.host.historyState.records.map((r) => r.playerName)).toEqual(['はなこ(2)', 'はなこ'])
    expect(room.host.historyState.records.every((r) => r.round === null)).toBe(true)
    expectAllInSync(room, [hanako])
    expect(hanako.missingAtRoll).toEqual([])
  })
})
