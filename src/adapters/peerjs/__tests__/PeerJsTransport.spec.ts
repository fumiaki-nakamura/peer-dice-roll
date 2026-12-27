import { describe, expect, it, vi } from 'vitest'
import { GuestRoomClient } from '../../../application/guest/GuestRoomClient'
import {
  formatVersion,
  poolTrajectories,
  setupHost,
} from '../../../application/host/__tests__/fixtures'
import type { ConnectionId, HostTransport } from '../../../application/ports/Transport'
import { guest, primaryOf } from '../../../domain/room/__tests__/fixtures'
import type { DeviceId } from '../../../domain/shared/DeviceId'
import { PeerJsGuestTransport, PeerJsHostTransport } from '../PeerJsTransport'
import { FakeNetwork } from './fakePeerJs'

const HOST_ID = 'p2pdice-host-1'
const TOKEN = 'secret-token'
const guestA = guest(0xa)

/** ホストの通信を包み、ホストに知らせた切断を記録する。 */
class RecordingHostTransport implements HostTransport {
  readonly disconnected: ConnectionId[] = []
  private readonly inner: HostTransport

  constructor(inner: HostTransport) {
    this.inner = inner
  }

  listen(handlers: Parameters<HostTransport['listen']>[0]): void {
    this.inner.listen({
      ...handlers,
      disconnected: (connection) => {
        this.disconnected.push(connection)
        handlers.disconnected(connection)
      },
    })
  }

  send: HostTransport['send'] = (to, path, message) => this.inner.send(to, path, message)

  disconnect(connection: ConnectionId): void {
    this.inner.disconnect(connection)
  }
}

/** テストでは ping を止め、再接続を短い間隔にする。 */
const testOptions = { ping: false, reconnect: { delays: [10] } } as const

async function openHost(
  network: FakeNetwork,
  options: { protocolVersion?: string; ping?: { interval: number } } = {},
) {
  const transport = new PeerJsHostTransport({
    id: HOST_ID,
    inviteToken: TOKEN,
    createPeer: network.createPeer,
    ...testOptions,
    ...options,
  })
  const recording = new RecordingHostTransport(transport)
  const ctx = setupHost({ transport: recording })
  await transport.open()

  return { ...ctx, disconnected: recording.disconnected }
}

function startGuest(
  network: FakeNetwork,
  deviceId: DeviceId,
  options: { inviteToken?: string; protocolVersion?: string; ping?: { interval: number } } = {},
) {
  const transport = new PeerJsGuestTransport({
    hostId: HOST_ID,
    inviteToken: options.inviteToken ?? TOKEN,
    createPeer: network.createPeer,
    ...testOptions,
    ...(options.ping === undefined ? {} : { ping: options.ping }),
    protocolVersion: options.protocolVersion,
  })
  const trajectories: ArrayBuffer[] = []
  const client = new GuestRoomClient({
    transport,
    deviceId,
    name: () => 'はなこ',
    formatVersion,
    onTrajectory: (payload) => trajectories.push(payload),
  })

  return { client, transport, trajectories }
}

describe('PeerJsTransport', () => {
  it('参加し、ホストのイベントを受け取り、コマンドを送れる', async () => {
    const network = new FakeNetwork()
    const host = await openHost(network)
    const { client } = startGuest(network, guestA)

    await client.start()
    await vi.waitFor(() => expect(client.status).toEqual({ kind: 'joined' }))
    host.host.addPlayer()
    expect(await client.addPlayer()).toEqual({ ok: true })

    await vi.waitFor(() => expect(client.replica.room).toEqual(host.host.roomState))
    expect(client.replica.hashes).toEqual(host.host.hashes)
  })

  it('大きな軌跡のバイナリも、分割して送られ ArrayBuffer で届く', async () => {
    const network = new FakeNetwork()
    const host = await openHost(network)
    const { client, trajectories } = startGuest(network, guestA)
    await client.start()
    await vi.waitFor(() => expect(client.status).toEqual({ kind: 'joined' }))
    const payload = new Uint8Array(40_000).map((_, i) => i % 251).buffer

    host.host.sendTrajectory(guestA, payload)

    await vi.waitFor(() => expect(trajectories).toHaveLength(1))
    expect(trajectories[0]).toBeInstanceOf(ArrayBuffer)
    expect(new Uint8Array(trajectories[0]!)).toEqual(new Uint8Array(payload))
  })

  it('招待トークンが違えば、INVALID_TOKEN で断られる', async () => {
    const network = new FakeNetwork()
    await openHost(network)
    const { client } = startGuest(network, guestA, { inviteToken: 'wrong' })

    await client.start()

    expect(client.status).toEqual({
      kind: 'ended',
      reason: 'rejected',
      rejectCode: 'INVALID_TOKEN',
    })
  })

  it('通信の版が違えば、PROTOCOL_MISMATCH で断られる', async () => {
    const network = new FakeNetwork()
    await openHost(network)
    const { client } = startGuest(network, guestA, { protocolVersion: '999' })

    await client.start()

    expect(client.status).toEqual({
      kind: 'ended',
      reason: 'rejected',
      rejectCode: 'PROTOCOL_MISMATCH',
    })
  })

  describe('ホストの Peer ID がまだ使用中のとき（リロードの直後。06 の 4）', () => {
    function hostTransport(network: FakeNetwork, errors: string[], maxWaitMs: number) {
      return new PeerJsHostTransport({
        id: HOST_ID,
        inviteToken: TOKEN,
        createPeer: network.createPeer,
        ...testOptions,
        idRetry: { intervalMs: 10, maxWaitMs },
        onError: (error) => errors.push(error.code),
      })
    }

    /** リロード前の登録が残っている状態にする。 */
    async function holdHostId(network: FakeNetwork) {
      const stale = network.createPeer(HOST_ID, {})
      await vi.waitFor(() => expect(network.peer(HOST_ID)).toBe(stale))

      return stale
    }

    it('少し待ってやり直し、前の登録が消えたら登録できる', async () => {
      const network = new FakeNetwork()
      const stale = await holdHostId(network)
      const errors: string[] = []
      const transport = hostTransport(network, errors, 1000)

      const opened = transport.open()
      await vi.waitFor(() => expect(errors.length).toBeGreaterThanOrEqual(2))
      ;(stale as { destroy(): void }).destroy()

      await expect(opened).resolves.toBe(HOST_ID)
      expect(new Set(errors)).toEqual(new Set(['unavailable-id']))
      transport.destroy()
    })

    it('決めた時間を過ぎても使用中なら、接続失敗として投げる', async () => {
      const network = new FakeNetwork()
      await holdHostId(network)
      const errors: string[] = []
      const transport = hostTransport(network, errors, 30)

      await expect(transport.open()).rejects.toMatchObject({ code: 'not-connected' })
      // 最初の1回と、10ms ごとの3回
      expect(errors).toEqual([
        'unavailable-id',
        'unavailable-id',
        'unavailable-id',
        'unavailable-id',
      ])
    })

    it('待っている間にやめたら、やり直さない', async () => {
      const network = new FakeNetwork()
      await holdHostId(network)
      const errors: string[] = []
      const transport = hostTransport(network, errors, 1000)

      const opened = transport.open().catch((error: unknown) => error)
      await vi.waitFor(() => expect(errors.length).toBeGreaterThanOrEqual(1))
      transport.destroy()
      const attempts = errors.length

      expect(await opened).toMatchObject({ code: 'closed' })
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(errors).toHaveLength(attempts)
    })
  })

  it('ping の往復の時間から、接続の品質をホストとゲストの両方に知らせる（UC-22）', async () => {
    const network = new FakeNetwork()
    const host = await openHost(network, { ping: { interval: 20 } })
    const { client, transport } = startGuest(network, guestA, { ping: { interval: 20 } })
    const qualities: (number | null)[] = []
    client.subscribe({ quality: (quality) => qualities.push(quality) })
    expect(host.host.linkQuality).toBeNull()

    await client.start()

    // 偽の回線はすぐに届くので、いちばん良い品質になる
    await vi.waitFor(() => expect(client.linkQuality).toBe(3))
    await vi.waitFor(() => expect(host.host.linkQuality).toBe(3))
    expect(qualities.at(-1)).toBe(3)

    // ゲストが閉じたら、ホストには測る相手がいなくなる
    transport.close()
    await vi.waitFor(() => expect(host.host.linkQuality).toBeNull())
    expect(client.linkQuality).toBe(0)
  })

  it('ホストがいなければ、つなげない（接続失敗）', async () => {
    const network = new FakeNetwork()
    const { client } = startGuest(network, guestA)

    await expect(client.start()).rejects.toMatchObject({ code: 'not-connected' })
  })

  it('回線が切れたらホスト接続待ちになり、自動でつなぎ直して参加し直す', async () => {
    const network = new FakeNetwork()
    const host = await openHost(network)
    const { client } = startGuest(network, guestA)
    await client.start()
    await vi.waitFor(() => expect(client.status).toEqual({ kind: 'joined' }))
    const statuses: string[] = []
    client.subscribe({ status: (status) => statuses.push(status.kind) })

    // 予告なしに DataChannel が閉じる
    for (const connection of network.peer(HOST_ID).connections) {
      connection.closeNow()
    }
    await vi.waitFor(() => expect(host.disconnected).toHaveLength(1))
    host.host.addPlayer()

    await vi.waitFor(() => expect(statuses).toEqual(['awaitingHost', 'connecting', 'joined']))
    await vi.waitFor(() => expect(client.replica.room).toEqual(host.host.roomState))
    expect(host.host.roomState.devices.find((device) => device.deviceId === guestA)?.presence).toBe(
      'online',
    )
  })

  it('強制退室: ゲストは理由を知ってやめる。ホストの切断の処理は呼ばない', async () => {
    const network = new FakeNetwork()
    const host = await openHost(network)
    const { client } = startGuest(network, guestA)
    await client.start()
    await vi.waitFor(() => expect(client.status).toEqual({ kind: 'joined' }))

    host.host.kick(guestA)

    await vi.waitFor(() =>
      expect(client.status).toEqual({ kind: 'ended', reason: 'kicked', rejectCode: null }),
    )
    expect(host.disconnected).toEqual([])
  })

  it('ゲストが閉じたら、ホストはオフラインにする', async () => {
    const network = new FakeNetwork()
    const host = await openHost(network)
    const { client } = startGuest(network, guestA)
    await client.start()
    await vi.waitFor(() => expect(client.status).toEqual({ kind: 'joined' }))

    client.abandon()

    await vi.waitFor(() =>
      expect(
        host.host.roomState.devices.find((device) => device.deviceId === guestA)?.presence,
      ).toBe('offline'),
    )
    expect(client.status).toEqual({ kind: 'ended', reason: 'left', rejectCode: null })
  })

  it('ロール: ゲストの要求で振り、記録がホストと一致する', async () => {
    const network = new FakeNetwork()
    const host = await openHost(network)
    const { client } = startGuest(network, guestA)
    await client.start()
    await vi.waitFor(() => expect(client.status).toEqual({ kind: 'joined' }))
    // 軌跡を受け取ったことにする（受信の部品の代わりに、ここで受信確認を送る）
    for (const trajectoryId of poolTrajectories(host, 3)) {
      client.acknowledgeTrajectory({ hostSessionId: host.pool.hostSessionId, trajectoryId })
    }
    await vi.waitFor(() => expect(host.host.isReady).toBe(true))
    host.host.startGame()
    host.host.skipTurn()

    expect(await client.requestRoll(primaryOf(host.room, guestA).playerId)).toEqual({ ok: true })

    await vi.waitFor(() => expect(client.replica.history).toEqual(host.host.historyState))
    expect(client.replica.history?.records).toHaveLength(1)
  })
})
