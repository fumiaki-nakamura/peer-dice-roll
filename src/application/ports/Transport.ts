import type { Brand } from '../../domain/shared/brand'
import type {
  GuestMessageMap,
  GuestRequestMap,
  HostMessageMap,
  RejectCode,
} from '../protocol/messages'

/*
 * 端末間の通信のポート（07 の `Transport`）。アプリケーション層はこの形だけを使い、
 * PeerJS（`PeerJsTransport`）か端末内の受け渡し（`LocalTransport`）かを知らない。
 *
 * 実装が守ること:
 * - 受け取ったメッセージは、`protocol/messages` のスキーマで確かめてから渡す（不正なものは捨てる）
 * - 同じ接続の中では、送った順に届ける（DataChannel の「信頼性あり・順序保証あり」。07 の通信の前提）
 * - ゲストの再接続は実装が自動で行い、つながるたびに `connected` を知らせる
 */

/** ホストから見た、ゲストとの1本の接続。再接続すると別の値になる。どの端末かは `hello` で分かる。 */
export type ConnectionId = Brand<string, 'ConnectionId'>

/**
 * 通信の失敗。相手に届かなかった・応答がなかった・接続を断られたことを表す。
 * つながった後のコマンドの拒否（応答の中の `RejectCode`）とは別。
 */
export class TransportError extends Error {
  override readonly name = 'TransportError'
  readonly code: TransportErrorCode
  /** 接続を断られた理由（`code` が `rejected` のとき。アプリの拒否理由に当たらなければ `null`）。 */
  readonly rejectCode: RejectCode | null

  constructor(code: TransportErrorCode, message: string, rejectCode: RejectCode | null = null) {
    super(message)
    this.code = code
    this.rejectCode = rejectCode
  }
}

/**
 * - `not-connected`: つながっていない・つなげなかった
 * - `rejected`: 接続を断られた（招待が無効・版が違う・満員など）。つなぎ直しても変わらない
 * - `closed`: 応答が来る前に接続が切れた
 * - `invalid-input`: 相手がスキーマに合わない要求として拒否した
 * - `timeout`: 応答が時間内に来なかった
 * - `remote-error`: 相手の処理が失敗した（不具合）
 */
export type TransportErrorCode =
  'not-connected' | 'rejected' | 'closed' | 'invalid-input' | 'timeout' | 'remote-error'

/** ホストが、ゲストからの要求を処理する関数。応答を返す。 */
export type GuestRequestHandlers = {
  readonly [K in keyof GuestRequestMap]: (
    input: GuestRequestMap[K]['input'],
    from: ConnectionId,
  ) => GuestRequestMap[K]['output'] | Promise<GuestRequestMap[K]['output']>
}

/** ホストが、ゲストからの一方向のメッセージを受け取る関数。 */
export type GuestMessageHandlers = {
  readonly [K in keyof GuestMessageMap]: (message: GuestMessageMap[K], from: ConnectionId) => void
}

/** ゲストが、ホストからの一方向のメッセージを受け取る関数。 */
export type HostMessageHandlers = {
  readonly [K in keyof HostMessageMap]: (message: HostMessageMap[K]) => void
}

/** ホスト側の通信。 */
export interface HostTransport {
  /** 受け取ったものを処理する関数を登録する。登録する前に届いたものは捨てる。 */
  listen(handlers: {
    readonly requests: GuestRequestHandlers
    readonly messages: GuestMessageHandlers
    /** ゲストとの接続が切れた（回線断・ゲストが閉じた）。ホストが `disconnect` したときは呼ばない。 */
    readonly disconnected: (connection: ConnectionId) => void
    /** 往復の時間を測った（接続の品質。UC-22）。測らない実装（端末内の受け渡し）は呼ばない。 */
    readonly latency?: (connection: ConnectionId, rttMs: number) => void
  }): void

  /** 1本の接続に送る。切れている接続には送らない（捨てる）。 */
  send<K extends keyof HostMessageMap>(to: ConnectionId, path: K, message: HostMessageMap[K]): void

  /** 接続を閉じる（強制退室・ルームを閉じる）。ゲストは再接続しない。 */
  disconnect(connection: ConnectionId): void
}

/**
 * ゲストから見た、ホストとの接続の状態。
 * - `connected`: つながった（再接続を含む）。このたびに `hello` を送る
 * - `reconnecting`: 切れて、つなぎ直している（ホスト接続待ち。04 の 1.1）
 * - `closed`: ホストが閉じた、または自分で閉じた。つなぎ直さない
 */
export type GuestLinkStatus = 'connected' | 'reconnecting' | 'closed'

/** ゲスト側の通信。つなぐ先（招待）は作るときに決める。 */
export interface GuestTransport {
  /** 受け取ったものを処理する関数を登録する。登録する前に届いたものは捨てる。 */
  listen(handlers: {
    readonly messages: HostMessageHandlers
    readonly status: (status: GuestLinkStatus) => void
    /** 往復の時間を測った（接続の品質。UC-22）。 */
    readonly latency?: (rttMs: number) => void
  }): void

  /** つなぐ。つながったら `connected` を知らせてから解決する。つながらなければ `TransportError` で拒否する。 */
  connect(): Promise<void>

  /** 要求を送り、応答を待つ。届かなければ `TransportError` で拒否する。 */
  request<K extends keyof GuestRequestMap>(
    path: K,
    input: GuestRequestMap[K]['input'],
  ): Promise<GuestRequestMap[K]['output']>

  /** 一方向のメッセージを送る。つながっていなければ捨てる。 */
  send<K extends keyof GuestMessageMap>(path: K, message: GuestMessageMap[K]): void

  /** 接続を閉じ、つなぎ直さない。 */
  close(): void
}
