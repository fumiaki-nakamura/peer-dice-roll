import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ConnectionId,
  type GuestLinkStatus,
  type GuestRequestHandlers,
  type HostTransport,
  TransportError,
} from '../../../application/ports/Transport'
import type { GuestCommand, HostMessageMap } from '../../../application/protocol/messages'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { PlayerId } from '../../../domain/shared/PlayerId'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import { LocalGuestTransport, LocalNetwork } from '../LocalTransport'

type Received = {
  [K in keyof HostMessageMap]: { path: K; message: HostMessageMap[K] }
}[keyof HostMessageMap]

let network: LocalNetwork
let host: HostTransport
/** テストごとに差し替えられる、ホストの要求の処理。 */
let requests: { -readonly [K in keyof GuestRequestHandlers]: GuestRequestHandlers[K] }
let acks: { message: unknown; from: ConnectionId }[]
let disconnected: ConnectionId[]

beforeEach(() => {
  network = new LocalNetwork()
  host = network.createHost()
  acks = []
  disconnected = []
  requests = {
    hello: () => ({ ok: false, reason: 'ROOM_FULL' }),
    command: () => ({ ok: true }),
    catchUp: () => {
      throw new Error('使わない')
    },
    fullResync: () => {
      throw new Error('使わない')
    },
  }
  host.listen({
    requests: {
      hello: (input, from) => requests.hello(input, from),
      command: (input, from) => requests.command(input, from),
      catchUp: (input, from) => requests.catchUp(input, from),
      fullResync: (input, from) => requests.fullResync(input, from),
    },
    messages: { trajectoryAck: (message, from) => acks.push({ message, from }) },
    disconnected: (connection) => disconnected.push(connection),
  })
})

/** 受け取ったものを記録するゲスト。 */
async function connectedGuest(): Promise<{
  guest: LocalGuestTransport
  received: Received[]
  statuses: GuestLinkStatus[]
}> {
  const guest = network.createGuest()
  const received: Received[] = []
  const statuses: GuestLinkStatus[] = []
  guest.listen({
    messages: {
      event: (message) => received.push({ path: 'event', message }),
      trajectory: (message) => received.push({ path: 'trajectory', message }),
      readiness: (message) => received.push({ path: 'readiness', message }),
      heartbeat: (message) => received.push({ path: 'heartbeat', message }),
      notice: (message) => received.push({ path: 'notice', message }),
    },
    status: (status) => statuses.push(status),
  })
  await guest.connect()

  return { guest, received, statuses }
}

describe('要求と応答', () => {
  it('ホストの処理が、要求と送ってきた接続を受け取り、応答を返す', async () => {
    const { guest, statuses } = await connectedGuest()
    const command = vi.fn(() => ({ ok: true }) as const)
    requests.command = command

    await expect(guest.request('command', { type: 'AddPlayer' })).resolves.toEqual({ ok: true })
    expect(command).toHaveBeenCalledWith({ type: 'AddPlayer' }, guest.connectionId)
    expect(statuses).toEqual(['connected'])
  })

  it('要求は複製して届く（ホストが書き換えても送った側に影響しない）', async () => {
    const { guest } = await connectedGuest()
    const sent: GuestCommand = {
      type: 'Rename',
      playerId: PlayerId.of('0000000e-0000-4000-8000-000000000001'),
      name: 'はなこ',
    }
    requests.command = (input) => {
      expect(input).not.toBe(sent)
      ;(input as { name: string }).name = '書き換え'

      return { ok: true }
    }

    await guest.request('command', sent)
    expect(sent.name).toBe('はなこ')
  })

  it('スキーマに合わない要求は invalid-input で拒否し、ホストの処理は呼ばない', async () => {
    const { guest } = await connectedGuest()
    const command = vi.fn(() => ({ ok: true }) as const)
    requests.command = command

    await expect(guest.request('command', { type: 'KickAll' } as never)).rejects.toMatchObject({
      code: 'invalid-input',
    })
    expect(command).not.toHaveBeenCalled()
  })

  it('スキーマに合わない応答は invalid-input で拒否する', async () => {
    const { guest } = await connectedGuest()
    requests.command = () => ({ ok: false, reason: 'NOPE' }) as never

    await expect(guest.request('command', { type: 'AddPlayer' })).rejects.toMatchObject({
      code: 'invalid-input',
    })
  })

  it('ホストの処理が例外を投げたら remote-error で拒否する', async () => {
    const { guest } = await connectedGuest()
    requests.command = () => {
      throw new Error('不具合')
    }

    await expect(guest.request('command', { type: 'AddPlayer' })).rejects.toMatchObject({
      code: 'remote-error',
    })
  })
})

describe('一方向のメッセージ', () => {
  it('ホストからゲストへ、送った順に届く', async () => {
    const { guest, received } = await connectedGuest()

    host.send(guest.connectionId!, 'readiness', { ready: true })
    host.send(guest.connectionId!, 'notice', { notice: 'kicked' })
    host.send(guest.connectionId!, 'readiness', { ready: false })
    await network.flush()

    expect(received).toEqual([
      { path: 'readiness', message: { ready: true } },
      { path: 'notice', message: { notice: 'kicked' } },
      { path: 'readiness', message: { ready: false } },
    ])
  })

  it('軌跡のバイナリは、複製した ArrayBuffer で届く', async () => {
    const { guest, received } = await connectedGuest()
    const buffer = new Uint8Array([1, 2, 3]).buffer

    host.send(guest.connectionId!, 'trajectory', buffer)
    await network.flush()

    const [delivered] = received
    expect(delivered?.path).toBe('trajectory')
    expect(delivered?.message).not.toBe(buffer)
    expect([...new Uint8Array(delivered!.message as ArrayBuffer)]).toEqual([1, 2, 3])
  })

  it('スキーマに合わないメッセージは届かない', async () => {
    const { guest, received } = await connectedGuest()

    host.send(guest.connectionId!, 'notice', { notice: 'bye' } as never)
    await network.flush()

    expect(received).toEqual([])
  })

  it('ゲストからホストへ。送ってきた接続も分かる', async () => {
    const { guest } = await connectedGuest()
    const ack = { hostSessionId: HostSessionId.of(7), trajectoryId: TrajectoryId.of(1) }

    guest.send('trajectoryAck', ack)
    await network.flush()

    expect(acks).toEqual([{ message: ack, from: guest.connectionId }])
  })
})

describe('接続の切断と復帰', () => {
  it('回線が切れると、ホストには切断、ゲストには再接続中を知らせ、応答待ちの要求は closed で拒否する', async () => {
    const { guest, statuses } = await connectedGuest()
    const connection = guest.connectionId!

    const pending = guest.request('command', { type: 'AddPlayer' })
    network.cut(guest)

    await expect(pending).rejects.toMatchObject({ code: 'closed' })
    await network.flush()
    expect(disconnected).toEqual([connection])
    expect(statuses).toEqual(['connected', 'reconnecting'])
    await expect(guest.request('command', { type: 'AddPlayer' })).rejects.toBeInstanceOf(
      TransportError,
    )
  })

  it('切れている間に送ったメッセージは届かない。戻ると新しい接続でつながる', async () => {
    const { guest, received, statuses } = await connectedGuest()
    const old = guest.connectionId!
    network.cut(guest)

    host.send(old, 'readiness', { ready: true })
    network.restore(guest)
    await network.flush()

    expect(received).toEqual([])
    expect(statuses).toEqual(['connected', 'reconnecting', 'connected'])
    expect(guest.connectionId).not.toBe(old)
    await expect(guest.request('command', { type: 'AddPlayer' })).resolves.toEqual({ ok: true })
  })

  it('ホストが閉じると、ゲストは closed になり、つなぎ直さない。ホストの切断の処理は呼ばない', async () => {
    const { guest, statuses } = await connectedGuest()

    host.disconnect(guest.connectionId!)
    await network.flush()
    network.restore(guest)

    expect(statuses).toEqual(['connected', 'closed'])
    expect(guest.connectionId).toBeNull()
    expect(disconnected).toEqual([])
  })

  it('ゲストが閉じると、ホストには切断を知らせる', async () => {
    const { guest, statuses } = await connectedGuest()
    const connection = guest.connectionId!

    guest.close()
    await network.flush()

    expect(statuses).toEqual(['connected', 'closed'])
    expect(disconnected).toEqual([connection])
  })

  it('ホストがいなければつながらない', async () => {
    const guest = new LocalNetwork().createGuest()

    await expect(guest.connect()).rejects.toMatchObject({ code: 'not-connected' })
  })
})
