import * as v from 'valibot'
import {
  type ConnectionId,
  type GuestLinkStatus,
  type GuestTransport,
  type HostTransport,
  TransportError,
} from '../../application/ports/Transport'
import {
  type GuestMessageMap,
  type GuestRequestMap,
  type HostMessageMap,
  guestMessageSchemas,
  guestRequestSchemas,
  hostMessageSchemas,
} from '../../application/protocol/messages'

/**
 * 同じプロセスの中でホストとゲストをつなぐ通信（07 の `LocalTransport`）。結合テストと、通信しないときに使う。
 *
 * 実際の通信に近づけるため、送るたびに値を複製し（型の情報や凍結は落ちる）、受け取る側でスキーマ検証する。
 * 届けるのは非同期（`setTimeout`）で、送った順を守る。回線の切断と復帰も起こせる。
 */
export class LocalNetwork {
  private host: LocalHostTransport | null = null
  private nextConnection = 0
  private pending = 0

  createHost(): HostTransport {
    if (this.host !== null) {
      throw new Error('ホストはすでにある')
    }
    this.host = new LocalHostTransport(this)

    return this.host
  }

  createGuest(): LocalGuestTransport {
    return new LocalGuestTransport(this)
  }

  /** 回線が切れたことにする。ホストには切断、ゲストには `reconnecting` を知らせる。 */
  cut(guest: LocalGuestTransport): void {
    guest.lose()
  }

  /** 切れた回線が戻ったことにする。ゲストは新しい接続でつながり直す。 */
  restore(guest: LocalGuestTransport): void {
    guest.reattach()
  }

  /** 送ったものがすべて届くまで待つ（テスト用）。 */
  async flush(): Promise<void> {
    while (this.pending > 0) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  /** @internal */
  deliver(task: () => void | Promise<void>): void {
    this.pending++
    setTimeout(() => {
      void Promise.resolve()
        .then(task)
        .finally(() => {
          this.pending--
        })
    }, 0)
  }

  /** @internal */
  attach(guest: LocalGuestTransport): ConnectionId | null {
    if (this.host === null) {
      return null
    }
    const connection = `local-${++this.nextConnection}` as ConnectionId
    this.host.attach(connection, guest)

    return connection
  }

  /** @internal ゲスト側から切れた（回線断・ゲストが閉じた）。 */
  detach(connection: ConnectionId): void {
    this.host?.detach(connection, true)
  }

  /** @internal */
  hostOf(): LocalHostTransport | null {
    return this.host
  }
}

/** 値を複製してスキーマで確かめる（通信を通したのと同じにする）。通らなければ `null`。 */
function overTheWire<T>(schema: v.GenericSchema<unknown, T>, value: unknown): { value: T } | null {
  const result = v.safeParse(schema, structuredClone(value))

  return result.success ? { value: result.output } : null
}

class LocalHostTransport implements HostTransport {
  private readonly network: LocalNetwork
  private readonly connections = new Map<ConnectionId, LocalGuestTransport>()
  private handlers: Parameters<HostTransport['listen']>[0] | null = null

  constructor(network: LocalNetwork) {
    this.network = network
  }

  listen(handlers: Parameters<HostTransport['listen']>[0]): void {
    this.handlers = handlers
  }

  send<K extends keyof HostMessageMap>(
    to: ConnectionId,
    path: K,
    message: HostMessageMap[K],
  ): void {
    const guest = this.connections.get(to)
    if (guest === undefined) {
      return
    }
    const copy = structuredClone(message)
    this.network.deliver(() => guest.receive(to, path, copy))
  }

  disconnect(connection: ConnectionId): void {
    const guest = this.connections.get(connection)
    if (guest === undefined) {
      return
    }
    this.detach(connection, false)
    this.network.deliver(() => guest.closedByHost(connection))
  }

  /** @internal */
  attach(connection: ConnectionId, guest: LocalGuestTransport): void {
    this.connections.set(connection, guest)
  }

  /** @internal */
  detach(connection: ConnectionId, notify: boolean): void {
    if (!this.connections.delete(connection)) {
      return
    }
    if (notify) {
      this.network.deliver(() => this.handlers?.disconnected(connection))
    }
  }

  /** @internal ゲストからの要求を処理して応答を返す。接続がなければ `null`。 */
  async handleRequest<K extends keyof GuestRequestMap>(
    from: ConnectionId,
    path: K,
    rawInput: unknown,
  ): Promise<{ output: unknown } | { error: TransportError }> {
    if (!this.connections.has(from) || this.handlers === null) {
      return { error: new TransportError('not-connected', 'ホストにつながっていない') }
    }
    const input = overTheWire(guestRequestSchemas[path].input, rawInput)
    if (input === null) {
      return { error: new TransportError('invalid-input', `不正な要求: ${String(path)}`) }
    }
    // 名前ごとに型の違う関数の表から引くので、K に合わせた型として扱う
    const handler = this.handlers.requests[path] as (
      input: GuestRequestMap[K]['input'],
      from: ConnectionId,
    ) => GuestRequestMap[K]['output'] | Promise<GuestRequestMap[K]['output']>
    try {
      return { output: structuredClone(await handler(input.value, from)) }
    } catch (error) {
      return {
        error: new TransportError('remote-error', `ホストの処理が失敗した: ${String(error)}`),
      }
    }
  }

  /** @internal */
  receive<K extends keyof GuestMessageMap>(from: ConnectionId, path: K, raw: unknown): void {
    if (!this.connections.has(from) || this.handlers === null) {
      return
    }
    const message = overTheWire(guestMessageSchemas[path], raw)
    if (message === null) {
      return
    }
    const handler = this.handlers.messages[path] as (
      message: GuestMessageMap[K],
      from: ConnectionId,
    ) => void
    handler(message.value, from)
  }
}

export class LocalGuestTransport implements GuestTransport {
  private readonly network: LocalNetwork
  private connection: ConnectionId | null = null
  private closed = false
  private handlers: Parameters<GuestTransport['listen']>[0] | null = null
  private readonly inFlight = new Set<(error: TransportError) => void>()

  constructor(network: LocalNetwork) {
    this.network = network
  }

  /** いまの接続（テスト用）。 */
  get connectionId(): ConnectionId | null {
    return this.connection
  }

  listen(handlers: Parameters<GuestTransport['listen']>[0]): void {
    this.handlers = handlers
  }

  async connect(): Promise<void> {
    if (this.connection !== null) {
      return
    }
    const connection = this.network.attach(this)
    if (connection === null) {
      throw new TransportError('not-connected', 'ホストがいない')
    }
    this.closed = false
    this.connection = connection
    this.emit('connected')
  }

  request<K extends keyof GuestRequestMap>(
    path: K,
    input: GuestRequestMap[K]['input'],
  ): Promise<GuestRequestMap[K]['output']> {
    const connection = this.connection
    const host = this.network.hostOf()
    if (connection === null || host === null) {
      return Promise.reject(new TransportError('not-connected', 'ホストにつながっていない'))
    }

    return new Promise((resolve, reject) => {
      const fail = (error: TransportError) => {
        this.inFlight.delete(fail)
        reject(error)
      }
      this.inFlight.add(fail)
      const copy = structuredClone(input)
      this.network.deliver(async () => {
        const result = await host.handleRequest(connection, path, copy)
        this.network.deliver(() => {
          if (!this.inFlight.has(fail)) {
            return
          }
          if (this.connection !== connection) {
            fail(new TransportError('closed', '応答が来る前に接続が切れた'))
            return
          }
          if ('error' in result) {
            fail(result.error)
            return
          }
          const output = overTheWire(guestRequestSchemas[path].output, result.output)
          if (output === null) {
            fail(new TransportError('invalid-input', `不正な応答: ${String(path)}`))
            return
          }
          this.inFlight.delete(fail)
          resolve(output.value)
        })
      })
    })
  }

  send<K extends keyof GuestMessageMap>(path: K, message: GuestMessageMap[K]): void {
    const connection = this.connection
    const host = this.network.hostOf()
    if (connection === null || host === null) {
      return
    }
    const copy = structuredClone(message)
    this.network.deliver(() => host.receive(connection, path, copy))
  }

  close(): void {
    if (this.connection !== null) {
      this.network.detach(this.connection)
      this.connection = null
    }
    this.failInFlight()
    if (!this.closed) {
      this.closed = true
      this.emit('closed')
    }
  }

  /** @internal ホストからのメッセージ。 */
  receive<K extends keyof HostMessageMap>(via: ConnectionId, path: K, raw: unknown): void {
    if (this.connection !== via || this.handlers === null) {
      return
    }
    const message = overTheWire(hostMessageSchemas[path], raw)
    if (message === null) {
      return
    }
    const handler = this.handlers.messages[path] as (message: HostMessageMap[K]) => void
    handler(message.value)
  }

  /** @internal ホストが接続を閉じた。 */
  closedByHost(via: ConnectionId): void {
    if (this.connection !== via) {
      return
    }
    this.connection = null
    this.failInFlight()
    this.closed = true
    this.emit('closed')
  }

  /** @internal 回線が切れた。 */
  lose(): void {
    if (this.connection === null) {
      return
    }
    this.network.detach(this.connection)
    this.connection = null
    this.failInFlight()
    this.emit('reconnecting')
  }

  /** @internal 回線が戻った。 */
  reattach(): void {
    if (this.connection !== null || this.closed) {
      return
    }
    const connection = this.network.attach(this)
    if (connection === null) {
      return
    }
    this.connection = connection
    this.emit('connected')
  }

  private failInFlight(): void {
    // 各 fail は自分自身だけを集合から消す。Set は回している途中で今の要素を消しても安全
    for (const fail of this.inFlight) {
      fail(new TransportError('closed', '応答が来る前に接続が切れた'))
    }
  }

  private emit(status: GuestLinkStatus): void {
    this.handlers?.status(status)
  }
}
