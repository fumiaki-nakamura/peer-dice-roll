import type { DiceCount } from '../../domain/shared/DiceCount'
import type { FormatVersion } from '../../domain/shared/FormatVersion'
import type { HostSessionId } from '../../domain/shared/HostSessionId'
import type { TrajectoryCache, TrajectoryHeaders } from '../ports/Trajectory'
import type { HelloRequest, TrajectoryAck } from '../protocol/messages'
import type { GuestRoomClient } from './GuestRoomClient'

/**
 * ゲストの軌跡の受信（07 の `GuestTrajectoryReceiver`）。
 *
 * - 届いた軌跡のヘッダーを確かめ、軌跡キャッシュに入れて、受信確認を返す（09 の3）
 * - ホストのセッションが変わったら、古いセッションの軌跡を捨てる（ホストのリロード。Q-36）
 * - ダイス数が変わったら、ほかのダイス数の軌跡を捨てる（09 のプールの方針）
 * - 再接続の `hello` で伝える、手元の軌跡を返す
 *
 * ゲストは物理演算をしない（P-3）。ここでは軌跡を受け取って置いておくだけで、再生は再生の側が行う。
 */
export class GuestTrajectoryReceiver {
  private readonly cache: TrajectoryCache
  private readonly headers: TrajectoryHeaders
  private readonly formatVersion: FormatVersion
  private readonly acknowledge: (ack: TrajectoryAck) => void
  private readonly diagnostic: (message: string) => void
  private session: HostSessionId | null = null

  constructor(params: {
    cache: TrajectoryCache
    headers: TrajectoryHeaders
    formatVersion: FormatVersion
    /** 受信確認をホストに送る。 */
    acknowledge: (ack: TrajectoryAck) => void
    diagnostic?: (message: string) => void
  }) {
    this.cache = params.cache
    this.headers = params.headers
    this.formatVersion = params.formatVersion
    this.acknowledge = params.acknowledge
    this.diagnostic = params.diagnostic ?? (() => {})
  }

  /** 届いた軌跡のバイナリ。ヘッダーが壊れている・データ形式の版が違うものは捨てる。 */
  receive(payload: ArrayBuffer): void {
    const header = this.headers.read(payload)
    if (header === null) {
      this.diagnostic('ヘッダーの壊れた軌跡を捨てた')
      return
    }
    if (header.formatVersion !== this.formatVersion) {
      this.diagnostic(`データ形式の版が違う軌跡を捨てた（${header.formatVersion}）`)
      return
    }

    this.useSession(header.hostSessionId)
    const ref = { hostSessionId: header.hostSessionId, trajectoryId: header.trajectoryId }
    this.cache.put(ref, payload)
    this.acknowledge(ref)
  }

  /** 再接続の `hello` で伝える、手元の軌跡（09 の参加者が変わったとき）。 */
  cachedFor(hostSessionId: HostSessionId | null): HelloRequest['cachedTrajectories'] {
    if (hostSessionId === null) {
      return null
    }

    return { hostSessionId, trajectoryIds: this.cache.idsOf(hostSessionId) }
  }

  /** ルームとの接続に合わせて、ホストのセッションとダイス数の変化を追う。戻り値を呼ぶとやめる。 */
  follow(client: GuestRoomClient): () => void {
    return client.subscribe({
      snapshot: (replica) => {
        if (replica.hostSessionId !== null) {
          this.useSession(replica.hostSessionId)
        }
      },
      events: (messages) => {
        for (const { event } of messages) {
          if (event.type === 'DiceSettingsChanged') {
            this.keepOnly(event.diceSettings.diceCount)
          }
        }
      },
    })
  }

  private useSession(hostSessionId: HostSessionId): void {
    if (this.session === hostSessionId) {
      return
    }
    this.session = hostSessionId
    this.cache.retainOnly(hostSessionId)
  }

  /** ほかのダイス数の軌跡を捨てる。 */
  private keepOnly(diceCount: DiceCount): void {
    if (this.session === null) {
      return
    }
    for (const trajectoryId of this.cache.idsOf(this.session)) {
      const ref = { hostSessionId: this.session, trajectoryId }
      const payload = this.cache.get(ref)
      if (payload === null || this.headers.read(payload)?.diceCount !== diceCount) {
        this.cache.delete(ref)
      }
    }
  }
}
