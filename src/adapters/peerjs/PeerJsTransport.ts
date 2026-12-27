import {
  ClientPeer,
  type Logger,
  PeerTsError,
  type PeerFactory,
  type PingOptions,
  RejectedError,
  type RetryPolicy,
  ServerPeer,
  defineContract,
} from 'peer-ts-promise'
import type { PeerOptions } from 'peerjs'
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
  PROTOCOL_VERSION,
  type RejectCode,
  guestMessageSchemas,
  guestRequestSchemas,
  hostMessageSchemas,
} from '../../application/protocol/messages'

/*
 * PeerJS（peer-ts-promise）による端末間の通信（07 の `PeerJsTransport`）。
 * アプリでライブラリを import してよいのは、このディレクトリだけ（07 の依存の向き）。
 *
 * メッセージの検証は、ライブラリの契約（contract）にアプリのスキーマを渡して、ライブラリに任せる。
 * 招待トークンの照合（07 の通信の前提）と通信の版の照合も、接続を受け入れるときにライブラリで行う。
 */

/** ゲスト → ホスト（要求と一方向のメッセージ）。 */
const toHost = defineContract({ requests: guestRequestSchemas, messages: guestMessageSchemas })
/** ホスト → ゲスト（一方向のメッセージ）。 */
const toGuest = defineContract({ messages: hostMessageSchemas })

/** 招待トークンが違うときに、接続を断る理由。アプリの拒否理由のコードと同じにする。 */
const INVALID_TOKEN: RejectCode = 'INVALID_TOKEN'

/** ホストとゲストに共通の、ライブラリに渡す設定。 */
export type PeerJsOptions = {
  /** シグナリングサーバ・ICE サーバ（STUN/TURN）など。既定は PeerJS 公開サーバ（Q-16）。 */
  readonly peerOptions?: PeerOptions
  /** PeerJS の `Peer` を作る関数（テストで偽物に差し替える）。 */
  readonly createPeer?: PeerFactory
  /** 診断の出力先（既定は出さない）。 */
  readonly logger?: Partial<Logger>
  /** ping の設定（既定は10秒ごと・3回で切断。07 の通信の前提）。 */
  readonly ping?: PingOptions | false
  /** 再接続の方針（既定は 1・2・4・8 秒、その後10秒ごと、回数の上限なし。04 の 1.1）。 */
  readonly reconnect?: Partial<RetryPolicy> | false
  /** 要求の応答待ち（既定5秒。07 の通信の前提）。 */
  readonly requestTimeout?: number
  /** 通信の版（テストで変えるときだけ指定する）。 */
  readonly protocolVersion?: string
}

/** ホストの Peer ID がまだ使用中（unavailable-id）のときの、登録のやり直し（06 の 4）。 */
export type IdRetryPolicy = {
  /** やり直すまでの間隔（ミリ秒）。 */
  readonly intervalMs: number
  /** あきらめるまでの時間（ミリ秒）。これを過ぎたら「接続失敗」にする。 */
  readonly maxWaitMs: number
}

/**
 * 既定は3秒ごとに60秒まで。リロード前の登録が閉じずに切れたとき、PeerJS のシグナリングサーバが
 * その登録を消すのは、生存確認が途絶えてから約60秒後の見込み（要検証。06 の 4）。
 */
const DEFAULT_ID_RETRY: IdRetryPolicy = { intervalMs: 3_000, maxWaitMs: 60_000 }

/** ライブラリの「接続を断る理由」を、アプリの拒否理由のコードにする。 */
function rejectCodeOf(reason: string): RejectCode | null {
  switch (reason) {
    case INVALID_TOKEN:
      return 'INVALID_TOKEN'
    case 'version-mismatch':
    case 'protocol-mismatch':
      return 'PROTOCOL_MISMATCH'
    case 'max-connections':
      return 'ROOM_FULL'
    default:
      return null
  }
}

/** ライブラリのエラーを、ポートの `TransportError` にする。 */
function toTransportError(error: unknown): TransportError {
  if (error instanceof TransportError) {
    return error
  }
  if (error instanceof RejectedError) {
    return new TransportError('rejected', error.message, rejectCodeOf(error.reason))
  }
  if (!(error instanceof PeerTsError)) {
    return new TransportError('closed', String(error))
  }

  switch (error.code) {
    case 'timeout':
      return new TransportError('timeout', error.message)
    case 'closed':
    case 'destroyed':
      return new TransportError('closed', error.message)
    case 'invalid-input':
    case 'invalid-output':
      return new TransportError('invalid-input', error.message)
    case 'remote':
    case 'not-found':
      return new TransportError('remote-error', error.message)
    case 'version-mismatch':
    case 'protocol-mismatch':
      return new TransportError('rejected', error.message, 'PROTOCOL_MISMATCH')
    default:
      return new TransportError('not-connected', error.message)
  }
}

/** ホスト側の通信。固定の Peer ID で待ち受け、招待トークンを持つゲストだけを受け入れる。 */
export class PeerJsHostTransport implements HostTransport {
  private readonly server: ServerPeer<typeof toGuest, typeof toHost>
  private readonly idRetry: IdRetryPolicy
  private handlers: Parameters<HostTransport['listen']>[0] | null = null
  private destroyed = false

  constructor(
    params: {
      /** ホストの Peer ID。固定にしておけば、リロードしても配った招待がそのまま使える（Q-07）。 */
      readonly id: string
      readonly inviteToken: string
      /** 同時に受け入れる接続の上限。満員の判定はルーム（R-1）が行うので、ここは余裕を持たせる。 */
      readonly maxConnections?: number
      /** エラーを知らせる先。`fatal` なら使えなくなった（04 の 1「接続失敗」）。 */
      readonly onError?: (error: PeerTsError, fatal: boolean) => void
      /** Peer ID がまだ使用中のときの、登録のやり直し（既定は3秒ごとに60秒まで）。 */
      readonly idRetry?: IdRetryPolicy
    } & PeerJsOptions,
  ) {
    this.idRetry = params.idRetry ?? DEFAULT_ID_RETRY
    this.server = new ServerPeer({
      version: params.protocolVersion ?? PROTOCOL_VERSION,
      sends: toGuest,
      receives: toHost,
      id: params.id,
      peerOptions: params.peerOptions,
      createPeer: params.createPeer,
      logger: params.logger,
      ping: params.ping,
      reconnect: params.reconnect,
      requestTimeout: params.requestTimeout,
      maxConnections: params.maxConnections ?? 16,
      accept: ({ metadata }) =>
        isRecord(metadata) && metadata['token'] === params.inviteToken
          ? true
          : { reject: INVALID_TOKEN },
      handlers: {
        requests: {
          hello: (input, { connection }) => this.require().requests.hello(input, idOf(connection)),
          command: (input, { connection }) =>
            this.require().requests.command(input, idOf(connection)),
          catchUp: (input, { connection }) =>
            this.require().requests.catchUp(input, idOf(connection)),
          fullResync: (input, { connection }) =>
            this.require().requests.fullResync(input, idOf(connection)),
        },
        messages: {
          trajectoryAck: (message, { connection }) =>
            this.handlers?.messages.trajectoryAck(message, idOf(connection)),
        },
      },
    })

    this.server.on('disconnect', ({ connection, info }) => {
      // ホストが自分で閉じたとき（強制退室・ルームを閉じる）は知らせない（ポートの決まり）
      if (info.code !== 'local') {
        this.handlers?.disconnected(idOf(connection))
      }
    })
    this.server.on('error', ({ error, fatal }) => params.onError?.(error, fatal))
    // ping の往復の時間（接続の品質。UC-22）
    this.server.on('ping', ({ connection, rtt }) => this.handlers?.latency?.(idOf(connection), rtt))
  }

  /**
   * シグナリングサーバに登録して待ち受けを始める。登録した Peer ID を返す。
   *
   * ホストがリロードした直後は、リロード前の登録がまだ残っていて、同じ Peer ID を取れないことがある。
   * そのときは少し待ってやり直す（06 の 4）。決めた時間を過ぎても取れなければ、ほかの失敗と同じく投げる。
   */
  async open(): Promise<string> {
    const { intervalMs, maxWaitMs } = this.idRetry
    for (let waited = 0; ; waited += intervalMs) {
      try {
        return await this.server.open()
      } catch (error) {
        const idTaken = error instanceof PeerTsError && error.code === 'unavailable-id'
        if (!idTaken || waited + intervalMs > maxWaitMs || this.destroyed) {
          throw toTransportError(error)
        }
      }
      await delay(intervalMs)
    }
  }

  /** すべての接続を閉じて、やめる（ルームを閉じたとき）。作り直さない限り使えない。 */
  destroy(): void {
    this.destroyed = true
    this.server.destroy()
  }

  listen(handlers: Parameters<HostTransport['listen']>[0]): void {
    this.handlers = handlers
  }

  send<K extends keyof HostMessageMap>(
    to: ConnectionId,
    path: K,
    message: HostMessageMap[K],
  ): void {
    const connection = this.server.connections.find((candidate) => candidate.id === to)
    if (connection === undefined || connection.state !== 'open') {
      return
    }
    try {
      connection.send(path, message as never)
    } catch {
      // 送っている途中で切れた。切断の知らせは別に届く
    }
  }

  disconnect(connection: ConnectionId): void {
    this.server.connections.find((candidate) => candidate.id === connection)?.close()
  }

  private require(): Parameters<HostTransport['listen']>[0] {
    if (this.handlers === null) {
      throw new Error('受け取る処理がまだ登録されていない')
    }

    return this.handlers
  }
}

/** ゲスト側の通信。招待（ホストの Peer ID と招待トークン）を持ってつなぐ。 */
export class PeerJsGuestTransport implements GuestTransport {
  private readonly client: ClientPeer<typeof toHost, typeof toGuest>
  private readonly hostId: string
  private readonly inviteToken: string
  private handlers: Parameters<GuestTransport['listen']>[0] | null = null
  private status: GuestLinkStatus | null = null

  constructor(params: { readonly hostId: string; readonly inviteToken: string } & PeerJsOptions) {
    this.hostId = params.hostId
    this.inviteToken = params.inviteToken
    this.client = new ClientPeer({
      version: params.protocolVersion ?? PROTOCOL_VERSION,
      sends: toHost,
      receives: toGuest,
      peerOptions: params.peerOptions,
      createPeer: params.createPeer,
      logger: params.logger,
      ping: params.ping,
      reconnect: params.reconnect,
      requestTimeout: params.requestTimeout,
      handlers: {
        messages: {
          event: (message) => this.handlers?.messages.event(message),
          trajectory: (payload) => this.handlers?.messages.trajectory(payload),
          readiness: (message) => this.handlers?.messages.readiness(message),
          heartbeat: (message) => this.handlers?.messages.heartbeat(message),
          notice: (message) => this.handlers?.messages.notice(message),
        },
      },
    })

    this.client.on('connect', () => this.emit('connected'))
    // ping の往復の時間（接続の品質。UC-22）
    this.client.on('ping', ({ rtt }) => this.handlers?.latency?.(rtt))
    this.client.on('disconnect', ({ reconnecting }) =>
      this.emit(reconnecting ? 'reconnecting' : 'closed'),
    )
    // つなぎ直している途中で断られた（招待が無効になったなど）。つなぎ直しても変わらないのでやめる
    this.client.on('state', ({ state }) => {
      if (state === 'idle' && this.status === 'reconnecting') {
        this.emit('closed')
      }
    })
  }

  listen(handlers: Parameters<GuestTransport['listen']>[0]): void {
    this.handlers = handlers
  }

  async connect(): Promise<void> {
    try {
      await this.client.connect(this.hostId, { metadata: { token: this.inviteToken } })
    } catch (error) {
      throw toTransportError(error)
    }
  }

  async request<K extends keyof GuestRequestMap>(
    path: K,
    input: GuestRequestMap[K]['input'],
  ): Promise<GuestRequestMap[K]['output']> {
    try {
      return (await this.client.request(path, input as never)) as GuestRequestMap[K]['output']
    } catch (error) {
      throw toTransportError(error)
    }
  }

  send<K extends keyof GuestMessageMap>(path: K, message: GuestMessageMap[K]): void {
    try {
      this.client.send(path, message as never)
    } catch {
      // つながっていなければ捨てる（ポートの決まり）
    }
  }

  close(): void {
    this.client.destroy()
    this.emit('closed')
  }

  private emit(status: GuestLinkStatus): void {
    if (this.status === status || this.status === 'closed') {
      return
    }
    this.status = status
    this.handlers?.status(status)
  }
}

function idOf(connection: { readonly id: string }): ConnectionId {
  return connection.id as ConnectionId
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
