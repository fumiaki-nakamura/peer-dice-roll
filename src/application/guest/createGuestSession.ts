import type { DeviceId } from '../../domain/shared/DeviceId'
import type { FormatVersion } from '../../domain/shared/FormatVersion'
import type { TrajectoryRef } from '../../domain/shared/TrajectoryRef'
import type { TrajectoryCache, TrajectoryHeaders } from '../ports/Trajectory'
import type { GuestTransport } from '../ports/Transport'
import { GuestRoomClient } from './GuestRoomClient'
import { GuestTrajectoryReceiver } from './GuestTrajectoryReceiver'
import type { RoomReplica } from './RoomReplica'

/**
 * ゲストとして参加するための部品を組み立てる。ルームとの接続（`GuestRoomClient`）と軌跡の受信をつなぐ:
 * - 届いた軌跡を受信の側に渡し、受信確認をルームとの接続から送る
 * - 再接続の `hello` に、手元の軌跡を付ける
 * - ホストのセッションとダイス数の変化を、受信の側に知らせる
 */
export function createGuestSession(params: {
  transport: GuestTransport
  deviceId: DeviceId
  name: () => string
  formatVersion: FormatVersion
  cache: TrajectoryCache
  headers: TrajectoryHeaders
  /** リロードした端末なら、保存しておいた複製。 */
  replica?: RoomReplica
  /** 軌跡を受け取って軌跡キャッシュに入れた（再生の側が、届くのを待っている軌跡か確かめる）。 */
  onTrajectoryStored?: (ref: TrajectoryRef) => void
  diagnostic?: (message: string) => void
}): { client: GuestRoomClient; receiver: GuestTrajectoryReceiver } {
  // 受信確認はルームとの接続から送るが、接続は受信の側を使って作るので、後から差し込む
  let client: GuestRoomClient | null = null
  const receiver = new GuestTrajectoryReceiver({
    cache: params.cache,
    headers: params.headers,
    formatVersion: params.formatVersion,
    acknowledge: (ack) => {
      client?.acknowledgeTrajectory(ack)
      params.onTrajectoryStored?.(ack)
    },
    diagnostic: params.diagnostic,
  })
  const created: GuestRoomClient = new GuestRoomClient({
    transport: params.transport,
    deviceId: params.deviceId,
    name: params.name,
    formatVersion: params.formatVersion,
    replica: params.replica,
    cachedTrajectories: () => receiver.cachedFor(created.replica.hostSessionId),
    onTrajectory: (payload) => receiver.receive(payload),
  })
  client = created
  receiver.follow(created)

  return { client: created, receiver }
}
