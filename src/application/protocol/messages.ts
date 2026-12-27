import * as v from 'valibot'
import type { HistoryState } from '../../domain/history/RollHistory'
import type { RollRecord } from '../../domain/history/RollRecord'
import type { RoomEvent } from '../../domain/room/RoomEvent'
import type { RoomState } from '../../domain/room/RoomState'
import type { DeviceId } from '../../domain/shared/DeviceId'
import type { FormatVersion } from '../../domain/shared/FormatVersion'
import type { HostSessionId } from '../../domain/shared/HostSessionId'
import type { PlayerId } from '../../domain/shared/PlayerId'
import type { StateHash } from '../../domain/shared/StateHash'
import type { TrajectoryId } from '../../domain/shared/TrajectoryId'
import {
  deviceIdSchema,
  formatVersionSchema,
  historyStateSchema,
  hostSessionIdSchema,
  playerIdSchema,
  rollRecordSchema,
  roomEventSchema,
  roomStateSchema,
  stateHashSchema,
  trajectoryIdSchema,
} from './domainSchemas'

/*
 * ホストとゲストが交わすメッセージ（07 の2章の公開言語）。
 *
 * 通信ライブラリ（peer-ts-promise）の「要求と応答」「一方向の送信」に載せる形にしてある:
 * - ゲスト → ホストの要求（応答を待つ）: hello・command・catchUp・fullResync
 * - ゲスト → ホストの一方向: trajectoryAck
 * - ホスト → ゲストの一方向: event・trajectory・readiness・heartbeat・notice
 *
 * 拒否は例外ではなく `{ ok: false, reason }` で返す。表示用の文言は入れない（07 の 4.6）。
 * 値は通信で変わらないもの（素のオブジェクト・配列・文字列・整数・真偽値・null・ArrayBuffer）だけにする。
 * アプリケーション層は通信ライブラリに依存しないので、ここでは型とスキーマだけを定義し、
 * ライブラリの契約（contract）への組み立てはアダプタ（PeerJsTransport）で行う。
 */

/** 通信の版。違う版の端末どうしはつながない（通信ライブラリの版の照合に渡す）。 */
export const PROTOCOL_VERSION = '1'

/** 拒否理由のコード（07）。UI はこのコードから各言語の文言を出す。 */
export const REJECT_CODES = [
  'ROOM_FULL',
  'GAME_IN_PROGRESS',
  'GAME_NOT_STARTED',
  'INVALID_TOKEN',
  'PROTOCOL_MISMATCH',
  'FORMAT_MISMATCH',
  'INVALID_NAME',
  'NOT_YOUR_PLAYER',
  'NOT_YOUR_TURN',
  'ALREADY_ROLLED',
  'REROLL_REQUIRED',
  'ROLL_IN_PROGRESS',
  'NOT_READY',
  'FORBIDDEN',
  'NOT_JOINED',
] as const

export type RejectCode = (typeof REJECT_CODES)[number]

/** 反映後のハッシュ。イベントとハートビートに付け、ゲストの複製のずれを見つける（07 の 1.1）。 */
export type SyncHashes = { readonly stateHash: StateHash; readonly historyHash: StateHash }

/** 履歴の送り方。参加時と食い違いのときは全量、再接続で一致していれば差分（07 の 1.1）。 */
export type HistoryPayload =
  | { readonly full: true; readonly state: HistoryState }
  | {
      readonly full: false
      /** この通し番号より後の記録だけ。 */
      readonly afterSequenceNo: number
      readonly records: readonly RollRecord[]
    }

/** ある時点の状態全体（07 の `snapshot`。`Welcome` と `FullResync`）。 */
export type Snapshot = {
  readonly hostSessionId: HostSessionId
  readonly room: RoomState
  readonly history: HistoryPayload
  readonly hashes: SyncHashes
  /** 準備中でないか（T-9）。ルームの状態には含めない。 */
  readonly ready: boolean
}

/** 確定した変更（07 の `event`）。`version` は当てはめた後の値。 */
export type EventMessage = {
  readonly version: number
  readonly event: RoomEvent
  readonly hashes: SyncHashes
}

export type Rejected = { readonly ok: false; readonly reason: RejectCode }

/** 参加・再接続（07 の `Hello`）。 */
export type HelloRequest = {
  readonly deviceId: DeviceId
  /** 主プレイヤーの名前。ホストが確かめる（不正なら `INVALID_NAME`）。 */
  readonly name: string
  readonly formatVersion: FormatVersion
  /** 再接続なら、手元の複製の `version`。初めてなら `null`。 */
  readonly lastVersion: number | null
  /** 再接続なら、手元の履歴の最新の記録の通し番号と連鎖ハッシュ。記録がなければ `null`。 */
  readonly historyCursor: { readonly sequenceNo: number; readonly chainHash: StateHash } | null
  /** ページを再読み込みせずに再接続したなら、手元の軌跡キャッシュにある軌跡。 */
  readonly cachedTrajectories: {
    readonly hostSessionId: HostSessionId
    readonly trajectoryIds: readonly TrajectoryId[]
  } | null
}

export type HelloReply = { readonly ok: true; readonly snapshot: Snapshot } | Rejected

/** ゲストからの操作の要求（07 のコマンド）。送った端末は接続から分かるので、端末 ID は入れない。 */
export type GuestCommand =
  | { readonly type: 'AddPlayer' }
  | { readonly type: 'RemovePlayer'; readonly playerId: PlayerId }
  | { readonly type: 'Rename'; readonly playerId: PlayerId; readonly name: string }
  | { readonly type: 'RequestRoll'; readonly playerId: PlayerId }
  | { readonly type: 'EndTurn'; readonly playerId: PlayerId }
  | { readonly type: 'Leave' }

export type CommandReply = { readonly ok: true } | Rejected

/** 取りこぼしたイベントの取り寄せ（07 の `RequestCatchUp`）。 */
export type CatchUpRequest = { readonly sinceVersion: number }

/** 足りないイベント。古すぎてホストに残っていなければ全量。 */
export type CatchUpReply =
  | { readonly full: false; readonly events: readonly EventMessage[] }
  | { readonly full: true; readonly snapshot: Snapshot }

/** 全量の再読込（07 の `RequestFullResync`）。異常系だけで使う。 */
export type FullResyncRequest = {
  readonly reason: 'HASH_MISMATCH'
  /** 手元で計算したハッシュ（調査用）。 */
  readonly hashes: SyncHashes
}

export type TrajectoryAck = {
  readonly hostSessionId: HostSessionId
  readonly trajectoryId: TrajectoryId
}

export type ReadinessMessage = { readonly ready: boolean }

/** 定期的に送る、今の `version` とハッシュ。イベントが来ない間のずれも見つける（07 の ping）。 */
export type HeartbeatMessage = {
  readonly version: number
  readonly hashes: SyncHashes
  readonly ready: boolean
}

/** 強制退室・ルームの終了の通知。このあとホストが切断する。 */
export type NoticeMessage = { readonly notice: 'kicked' | 'roomClosed' }

/** ゲストからホストへの要求の名前と、入力・応答の型。 */
export type GuestRequestMap = {
  readonly hello: { readonly input: HelloRequest; readonly output: HelloReply }
  readonly command: { readonly input: GuestCommand; readonly output: CommandReply }
  readonly catchUp: { readonly input: CatchUpRequest; readonly output: CatchUpReply }
  readonly fullResync: { readonly input: FullResyncRequest; readonly output: Snapshot }
}

/** ゲストからホストへの一方向のメッセージの名前と型。 */
export type GuestMessageMap = {
  readonly trajectoryAck: TrajectoryAck
}

/** ホストからゲストへの一方向のメッセージの名前と型。 */
export type HostMessageMap = {
  readonly event: EventMessage
  /** 軌跡のバイナリ（07 の `TrajectoryOffer`）。中身は軌跡コーデックが確かめる。 */
  readonly trajectory: ArrayBuffer
  readonly readiness: ReadinessMessage
  readonly heartbeat: HeartbeatMessage
  readonly notice: NoticeMessage
}

/** 要求ごとの、入力と応答のスキーマ。 */
export type RequestSchemas<M extends Record<string, { input: unknown; output: unknown }>> = {
  readonly [K in keyof M]: {
    readonly input: v.GenericSchema<unknown, M[K]['input']>
    readonly output: v.GenericSchema<unknown, M[K]['output']>
  }
}

/** 一方向のメッセージごとのスキーマ。 */
export type MessageSchemas<M> = { readonly [K in keyof M]: v.GenericSchema<unknown, M[K]> }

/* ---------- スキーマ ---------- */

const integerAtLeast = (min: number) => v.pipe(v.number(), v.integer(), v.minValue(min))

/** 利用者が入れた名前。中身はホストが確かめるので、ここでは長さの上限だけを見る（悪意のある巨大な文字列を防ぐ）。 */
const rawNameSchema = v.pipe(v.string(), v.maxLength(256))

const syncHashesSchema = v.object({ stateHash: stateHashSchema, historyHash: stateHashSchema })

const rejectedSchema = v.object({ ok: v.literal(false), reason: v.picklist(REJECT_CODES) })

const snapshotSchema: v.GenericSchema<unknown, Snapshot> = v.object({
  hostSessionId: hostSessionIdSchema,
  room: roomStateSchema,
  history: v.variant('full', [
    v.object({ full: v.literal(true), state: historyStateSchema }),
    v.object({
      full: v.literal(false),
      afterSequenceNo: integerAtLeast(0),
      records: v.array(rollRecordSchema),
    }),
  ]),
  hashes: syncHashesSchema,
  ready: v.boolean(),
})

const eventMessageSchema: v.GenericSchema<unknown, EventMessage> = v.object({
  version: integerAtLeast(1),
  event: roomEventSchema,
  hashes: syncHashesSchema,
})

const helloRequestSchema: v.GenericSchema<unknown, HelloRequest> = v.object({
  deviceId: deviceIdSchema,
  name: rawNameSchema,
  formatVersion: formatVersionSchema,
  lastVersion: v.nullable(integerAtLeast(0)),
  historyCursor: v.nullable(
    v.object({ sequenceNo: integerAtLeast(1), chainHash: stateHashSchema }),
  ),
  cachedTrajectories: v.nullable(
    v.object({
      hostSessionId: hostSessionIdSchema,
      trajectoryIds: v.pipe(v.array(trajectoryIdSchema), v.maxLength(100)),
    }),
  ),
})

const helloReplySchema: v.GenericSchema<unknown, HelloReply> = v.variant('ok', [
  v.object({ ok: v.literal(true), snapshot: snapshotSchema }),
  rejectedSchema,
])

const guestCommandSchema: v.GenericSchema<unknown, GuestCommand> = v.variant('type', [
  v.object({ type: v.literal('AddPlayer') }),
  v.object({ type: v.literal('RemovePlayer'), playerId: playerIdSchema }),
  v.object({ type: v.literal('Rename'), playerId: playerIdSchema, name: rawNameSchema }),
  v.object({ type: v.literal('RequestRoll'), playerId: playerIdSchema }),
  v.object({ type: v.literal('EndTurn'), playerId: playerIdSchema }),
  v.object({ type: v.literal('Leave') }),
])

const commandReplySchema: v.GenericSchema<unknown, CommandReply> = v.variant('ok', [
  v.object({ ok: v.literal(true) }),
  rejectedSchema,
])

const catchUpReplySchema: v.GenericSchema<unknown, CatchUpReply> = v.variant('full', [
  v.object({ full: v.literal(false), events: v.array(eventMessageSchema) }),
  v.object({ full: v.literal(true), snapshot: snapshotSchema }),
])

/** ゲストからホストへの要求と、その応答のスキーマ。 */
export const guestRequestSchemas: RequestSchemas<GuestRequestMap> = {
  hello: { input: helloRequestSchema, output: helloReplySchema },
  command: { input: guestCommandSchema, output: commandReplySchema },
  catchUp: {
    input: v.object({ sinceVersion: integerAtLeast(0) }),
    output: catchUpReplySchema,
  },
  fullResync: {
    input: v.object({ reason: v.literal('HASH_MISMATCH'), hashes: syncHashesSchema }),
    output: snapshotSchema,
  },
}

/** ゲストからホストへの一方向のメッセージのスキーマ。 */
export const guestMessageSchemas: MessageSchemas<GuestMessageMap> = {
  trajectoryAck: v.object({ hostSessionId: hostSessionIdSchema, trajectoryId: trajectoryIdSchema }),
}

/** ホストからゲストへの一方向のメッセージのスキーマ。 */
export const hostMessageSchemas: MessageSchemas<HostMessageMap> = {
  event: eventMessageSchema,
  trajectory: v.instance(ArrayBuffer),
  readiness: v.object({ ready: v.boolean() }),
  heartbeat: v.object({ version: integerAtLeast(0), hashes: syncHashesSchema, ready: v.boolean() }),
  notice: v.object({ notice: v.picklist(['kicked', 'roomClosed']) }),
}
