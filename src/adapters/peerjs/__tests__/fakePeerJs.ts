import type { DataConnectionLike, PeerFactory, PeerLike } from 'peer-ts-promise'
import { type PeerConnectOption, type PeerOptions, util } from 'peerjs'

/*
 * テスト用の偽の PeerJS（peer-ts-promise のテストの偽物と同じ振る舞いを、必要な分だけ書いたもの）。
 * シグナリングの「ネットワーク」に Peer が登録し、DataConnection の組が非同期・送った順にデータを届ける。
 * データは PeerJS の本物の binary シリアライズ（大きなメッセージの分割を含む）を通す。
 */

type Packable = Parameters<typeof util.pack>[0]

/** PeerJS の `serialization: "binary"` の受け手が受け取るもの。大きなメッセージは分割して送り、つないで戻す。 */
function throughBinaryPack(data: unknown): unknown {
  const packed = util.pack(data as Packable)
  if (packed instanceof Promise) {
    throw new TypeError('この偽物は Blob に対応しない')
  }
  if (packed.byteLength <= util.chunkedMTU) {
    return util.unpack(packed)
  }

  const parts = util.chunk(packed).map((chunk) => new Uint8Array(chunk.data))
  const merged = new Uint8Array(parts.reduce((length, part) => length + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    merged.set(part, offset)
    offset += part.byteLength
  }

  return util.unpack(merged as unknown as ArrayBuffer)
}

type AnyListener = (...args: never[]) => void

class FakeEmitter {
  private readonly listeners = new Map<string, Set<AnyListener>>()

  on(event: string, listener: AnyListener): this {
    let set = this.listeners.get(event)
    if (set === undefined) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener)

    return this
  }

  off(event: string, listener: AnyListener): this {
    this.listeners.get(event)?.delete(listener)

    return this
  }

  emit(event: string, ...args: unknown[]): void {
    // 呼んでいる途中で購読が外れてもよいように、その時点の一覧で回す
    for (const listener of Array.from(this.listeners.get(event) ?? [])) {
      // 受け取る側（ライブラリ）は、イベントごとに決まった型の引数を受け取る
      ;(listener as (...values: unknown[]) => void)(...args)
    }
  }
}

function peerError(type: string, message: string): Error & { type: string } {
  return Object.assign(new Error(message), { type })
}

let connectionCounter = 0

export class FakeDataConnection extends FakeEmitter implements DataConnectionLike {
  open = false
  closed = false
  partner: FakeDataConnection | null = null
  readonly peer: string
  readonly connectionId: string
  readonly metadata: unknown

  constructor(peer: string, connectionId: string, metadata: unknown) {
    super()
    this.peer = peer
    this.connectionId = connectionId
    this.metadata = metadata
  }

  send(data: unknown): void {
    if (!this.open) {
      this.emit('error', peerError('not-open-yet', 'Connection is not open.'))
      return
    }
    const copy = throughBinaryPack(data)
    const partner = this.partner
    queueMicrotask(() => {
      if (partner !== null && partner.open) {
        partner.emit('data', copy)
      }
    })
  }

  close(options?: { flush?: boolean }): void {
    if (options?.flush === true) {
      const partner = this.partner
      queueMicrotask(() => partner?.closeNow())
      return
    }
    this.closeNow()
  }

  /** この側を閉じる。相手は次のマイクロタスクで気づく（予告なしの回線断にも使う）。 */
  closeNow(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    const wasOpen = this.open
    this.open = false
    if (wasOpen) {
      this.emit('close')
    }
    const partner = this.partner
    if (partner !== null && !partner.closed) {
      queueMicrotask(() => partner.closeNow())
    }
  }
}

export class FakePeer extends FakeEmitter implements PeerLike {
  id: string | undefined
  open = false
  disconnected = false
  destroyed = false
  readonly connections: FakeDataConnection[] = []
  private readonly network: FakeNetwork

  constructor(network: FakeNetwork, id: string | undefined, _options: PeerOptions) {
    super()
    this.network = network
    this.id = id
    queueMicrotask(() => network.register(this))
  }

  connect(peerId: string, options?: PeerConnectOption): FakeDataConnection | undefined {
    if (this.disconnected || this.destroyed) {
      this.emit('error', peerError('disconnected', 'Cannot connect after disconnecting.'))
      return undefined
    }
    const connection = new FakeDataConnection(
      peerId,
      `dc_${++connectionCounter}`,
      options?.metadata,
    )
    this.connections.push(connection)
    queueMicrotask(() => this.network.dial(this, connection, peerId))

    return connection
  }

  reconnect(): void {
    this.disconnected = false
    queueMicrotask(() => this.network.register(this))
  }

  destroy(): void {
    if (this.destroyed) {
      return
    }
    this.disconnected = true
    this.open = false
    this.network.unregister(this)
    for (const connection of this.connections) {
      connection.closeNow()
    }
    this.destroyed = true
    this.emit('close')
  }
}

/** シグナリングサーバの代わり。Peer ID ごとに Peer を登録し、接続をつなぐ。 */
export class FakeNetwork {
  private readonly peers = new Map<string, FakePeer>()
  private idCounter = 0

  readonly createPeer: PeerFactory = (id, options) => new FakePeer(this, id, options)

  register(peer: FakePeer): void {
    if (peer.destroyed || peer.disconnected) {
      return
    }
    const id = peer.id ?? `peer-${++this.idCounter}`
    const holder = this.peers.get(id)
    if (holder !== undefined && holder !== peer) {
      peer.emit('error', peerError('unavailable-id', `ID "${id}" is taken`))
      peer.destroy()
      return
    }
    this.peers.set(id, peer)
    peer.id = id
    peer.open = true
    peer.emit('open', id)
  }

  unregister(peer: FakePeer): void {
    if (peer.id !== undefined && this.peers.get(peer.id) === peer) {
      this.peers.delete(peer.id)
    }
  }

  dial(from: FakePeer, local: FakeDataConnection, remoteId: string): void {
    const target = this.peers.get(remoteId)
    if (target === undefined || !target.open) {
      from.emit('error', peerError('peer-unavailable', `Could not connect to peer ${remoteId}`))
      return
    }
    const remote = new FakeDataConnection(from.id ?? '', local.connectionId, local.metadata)
    remote.partner = local
    local.partner = remote
    target.connections.push(remote)
    target.emit('connection', remote)
    queueMicrotask(() => {
      if (local.closed || remote.closed) {
        return
      }
      remote.open = true
      local.open = true
      remote.emit('open')
      local.emit('open')
    })
  }

  /** その Peer ID の Peer。 */
  peer(id: string): FakePeer {
    const peer = this.peers.get(id)
    if (peer === undefined) {
      throw new Error(`Peer がない: ${id}`)
    }

    return peer
  }
}
