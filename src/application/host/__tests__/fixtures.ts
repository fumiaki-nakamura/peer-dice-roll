import { expect } from 'vitest'
import { type LocalGuestTransport, LocalNetwork } from '../../../adapters/local/LocalTransport'
import { type HistoryState, RollHistory } from '../../../domain/history/RollHistory'
import { sequenceRandom } from '../../../domain/outcome/__tests__/fakeRandom'
import { OutcomeGenerator } from '../../../domain/outcome/OutcomeGenerator'
import { UniformMethod } from '../../../domain/outcome/OutcomeMethod'
import { RollService } from '../../../domain/roll/RollService'
import { applyRoomEvent } from '../../../domain/room/applyRoomEvent'
import { openRoom, rollIdGenerator } from '../../../domain/room/__tests__/fixtures'
import type { Room } from '../../../domain/room/Room'
import type { RoomState } from '../../../domain/room/RoomState'
import { roomStateHash } from '../../../domain/room/roomStateHash'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import type { DeviceId } from '../../../domain/shared/DeviceId'
import { DieFace } from '../../../domain/shared/DieFace'
import { FormatVersion } from '../../../domain/shared/FormatVersion'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import type { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import { TrajectoryPool } from '../../../domain/trajectory/TrajectoryPool'
import type { GuestLinkStatus, HostTransport } from '../../ports/Transport'
import type {
  EventMessage,
  HelloReply,
  HelloRequest,
  HostMessageMap,
  Snapshot,
} from '../../protocol/messages'
import { HostRoomService } from '../HostRoomService'

export const formatVersion = FormatVersion.of(1)
export const hostSessionId = HostSessionId.of(7)
export const timing = { startDelayMs: 20, settleMs: 1000 }

export type Received = {
  [K in keyof HostMessageMap]: { path: K; message: HostMessageMap[K] }
}[keyof HostMessageMap]

export type HostContext = {
  network: LocalNetwork
  /** ホストの通信（軌跡のバイナリを直接送るテストなどに使う）。 */
  transport: HostTransport
  host: HostRoomService
  room: Room
  pool: TrajectoryPool
  /** 出目生成器（ホストだけが持つ）。 */
  generator: OutcomeGenerator
  /** ロールの時刻を進める。 */
  advance(ms: number): void
}

/**
 * ホスト（たろう）がルームを開いたところ。プールは空。
 * 通信は既定で LocalTransport。`transport` を渡すと、そちらを使う（`network` は使われない）。
 */
export function setupHost(params: { room?: Room; transport?: HostTransport } = {}): HostContext {
  const network = new LocalNetwork()
  const room = params.room ?? openRoom({ hostName: 'たろう' })
  const generator = new OutcomeGenerator(UniformMethod.create(), sequenceRandom([0, 0.5]))
  const pool = new TrajectoryPool({
    hostSessionId,
    formatVersion,
    diceCount: room.state.diceSettings.diceCount,
  })
  let now = 1_000_000
  const transport = params.transport ?? network.createHost()
  const host = new HostRoomService({
    room,
    history: RollHistory.empty(room.state.roomId),
    generator,
    pool,
    rollService: new RollService({ room, generator, pool, timing }),
    transport,
    formatVersion,
    clock: () => now,
    generateRollId: rollIdGenerator(),
  })

  return {
    network,
    transport,
    host,
    room,
    pool,
    generator,
    advance: (ms) => {
      now += ms
    },
  }
}

/** プールに軌跡を入れ、ID を返す（ゲストにはまだ配っていない）。 */
export function poolTrajectories(ctx: HostContext, count: number): TrajectoryId[] {
  const { diceCount } = ctx.pool

  const ids = Array.from({ length: count }, (_, i) => {
    const trajectory = ctx.pool.add({
      formatVersion,
      diceCount,
      naturalFaces: Array.from({ length: diceCount }, () => DieFace.of(1)),
      frameCount: 180,
      durationMs: 3000,
      seed: AnimationSeed.of(i + 1),
    })

    return trajectory!.trajectoryId
  })
  ctx.host.refreshReadiness()

  return ids
}

/** 受け取ったものを記録し、イベントを当てはめて複製を作るゲスト。 */
export class TestGuest {
  readonly transport: LocalGuestTransport
  readonly received: Received[] = []
  readonly statuses: GuestLinkStatus[] = []
  room: RoomState | null = null
  history: HistoryState | null = null

  constructor(network: LocalNetwork) {
    this.transport = network.createGuest()
    this.transport.listen({
      messages: {
        event: (message) => {
          this.received.push({ path: 'event', message })
          this.applyEvent(message)
        },
        trajectory: (message) => this.received.push({ path: 'trajectory', message }),
        readiness: (message) => this.received.push({ path: 'readiness', message }),
        heartbeat: (message) => this.received.push({ path: 'heartbeat', message }),
        notice: (message) => this.received.push({ path: 'notice', message }),
      },
      status: (status) => this.statuses.push(status),
    })
  }

  /** つないで `hello` を送る。受け入れられたら、状態全体から複製を作る。 */
  async join(
    deviceId: DeviceId,
    name: string,
    overrides: Partial<HelloRequest> = {},
  ): Promise<HelloReply> {
    await this.transport.connect()
    const reply = await this.transport.request('hello', {
      deviceId,
      name,
      formatVersion,
      lastVersion: null,
      historyCursor: null,
      cachedTrajectories: null,
      ...overrides,
    })
    if (reply.ok) {
      this.applySnapshot(reply.snapshot)
    }

    return reply
  }

  applySnapshot(snapshot: Snapshot): void {
    this.room = snapshot.room
    if (snapshot.history.full) {
      this.history = snapshot.history.state
    } else {
      for (const record of snapshot.history.records) {
        this.history = RollHistory.apply(this.history!, { type: 'DiceRolled', record })
      }
    }
  }

  /** 届いたイベントを当てはめ、付いてきたハッシュと一致することを確かめる（07 の 1.1）。 */
  applyEvent(message: EventMessage): void {
    if (this.room === null || this.history === null) {
      return
    }
    expect(message.version).toBe(this.room.version + 1)
    this.room = applyRoomEvent(this.room, message.event)
    if (RollHistory.isHistoryEvent(message.event)) {
      this.history = RollHistory.apply(this.history, message.event)
    }
    expect(roomStateHash(this.room)).toBe(message.hashes.stateHash)
    expect(RollHistory.headHash(this.history)).toBe(message.hashes.historyHash)
  }

  /** 受け取ったイベントの種類。 */
  eventTypes(): string[] {
    return this.received.flatMap((item) => (item.path === 'event' ? [item.message.event.type] : []))
  }

  /** 受け取った、イベント以外のメッセージ。 */
  messagesOf<K extends keyof HostMessageMap>(path: K): HostMessageMap[K][] {
    return this.received.flatMap((item) =>
      item.path === path ? [item.message as HostMessageMap[K]] : [],
    )
  }
}
