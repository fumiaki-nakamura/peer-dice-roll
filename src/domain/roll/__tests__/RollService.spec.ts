import { describe, expect, it } from 'vitest'
import { type HistoryState, RollHistory } from '../../history/RollHistory'
import { sequenceRandom } from '../../outcome/__tests__/fakeRandom'
import { OutcomeGenerator } from '../../outcome/OutcomeGenerator'
import { BagMethod, type OutcomeMethod, UniformMethod } from '../../outcome/OutcomeMethod'
import { applyRoomEvent } from '../../room/applyRoomEvent'
import type { Room } from '../../room/Room'
import type { StampedRoomEvent } from '../../room/RoomEvent'
import {
  guest,
  hostDevice,
  name,
  openRoom,
  primaryOf,
  rollIdGenerator,
} from '../../room/__tests__/fixtures'
import { AnimationSeed } from '../../shared/AnimationSeed'
import type { DeviceId } from '../../shared/DeviceId'
import { DiceCount } from '../../shared/DiceCount'
import { DieFace } from '../../shared/DieFace'
import { FormatVersion } from '../../shared/FormatVersion'
import { HostSessionId } from '../../shared/HostSessionId'
import type { PlayerId } from '../../shared/PlayerId'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { TrajectoryPool } from '../../trajectory/TrajectoryPool'
import { RollService } from '../RollService'

const guestA = guest(0xa)
const guestB = guest(0xb)
const timing = { startDelayMs: 20, settleMs: 1500 }
const DURATION_MS = 3000

type Context = {
  room: Room
  generator: OutcomeGenerator
  pool: TrajectoryPool
  service: RollService
  history: HistoryState
  nextRollId: ReturnType<typeof rollIdGenerator>
}

/**
 * ホスト（たろう）・はなこ・じろうの3人で開始したルームと、軌跡を3件貯めて全ゲストに配り終えたプール。
 * 出目の乱数は 0 → 1、0.5 → 4、0.999 → 6 を順に返す。
 */
function setup(
  params: {
    free?: boolean
    solo?: boolean
    diceCount?: number
    method?: OutcomeMethod
    deliverTo?: readonly DeviceId[]
  } = {},
): Context {
  const room =
    params.solo === true
      ? openRoom({ solo: true, hostName: 'たろう' })
      : openRoom({ hostName: 'たろう' })
  if (params.solo !== true) {
    room.join(guestA, name('はなこ'))
    room.join(guestB, name('じろう'))
  }
  room.changeDiceSettings(hostDevice, {
    diceCount: DiceCount.of(params.diceCount ?? 2),
    turnRule: params.free === true ? 'free' : 'ordered',
  })
  if (params.solo !== true) {
    room.startGame(hostDevice)
  }

  const { diceCount } = room.state.diceSettings
  const pool = new TrajectoryPool({
    hostSessionId: HostSessionId.of(7),
    formatVersion: FormatVersion.of(1),
    diceCount,
  })
  for (let i = 0; i < pool.capacity; i++) {
    const trajectory = pool.add({
      formatVersion: FormatVersion.of(1),
      diceCount,
      naturalFaces: Array.from({ length: diceCount }, () => DieFace.of(1)),
      frameCount: 180,
      durationMs: DURATION_MS,
      seed: AnimationSeed.of(i + 1),
    })!
    for (const deviceId of params.deliverTo ?? [guestA, guestB]) {
      pool.markDelivered(trajectory.trajectoryId, deviceId)
    }
  }

  const generator = new OutcomeGenerator(
    params.method ?? UniformMethod.create(),
    sequenceRandom([0, 0.5, 0.999]),
  )

  return {
    room,
    generator,
    pool,
    service: new RollService({ room, generator, pool, timing }),
    history: RollHistory.empty(room.state.roomId),
    nextRollId: rollIdGenerator(),
  }
}

/** ホストの流れで振る。返ったイベントをホストの履歴に当てはめる。 */
function roll(
  ctx: Context,
  actor: DeviceId,
  playerId: PlayerId,
  now: number,
  options: { onBehalf?: boolean; onlineGuests?: readonly DeviceId[] } = {},
) {
  const result = ctx.service.roll({
    actor,
    playerId,
    onBehalf: options.onBehalf,
    onlineGuests: options.onlineGuests ?? [guestA, guestB],
    history: ctx.history,
    rollId: ctx.nextRollId(),
    now,
  })
  for (const { event } of result.events) {
    if (RollHistory.isHistoryEvent(event)) {
      ctx.history = RollHistory.apply(ctx.history, event)
    }
  }

  return result
}

const taroOf = (ctx: Context) => primaryOf(ctx.room, hostDevice).playerId
const hanakoOf = (ctx: Context) => primaryOf(ctx.room, guestA).playerId

describe('RollService.roll', () => {
  it('出目を決め、軌跡を取り出し、記録を作ってルームに記録する', () => {
    const ctx = setup()

    const { events, record, trajectory } = roll(ctx, hostDevice, taroOf(ctx), 1_000)

    expect(record).toMatchObject({
      sequenceNo: 1,
      rolledAt: 1_000,
      playerId: taroOf(ctx),
      playerName: 'たろう',
      rolledBy: taroOf(ctx),
      rolledByName: 'たろう',
      round: 1,
      replaces: null,
      outcome: { faces: [1, 4] },
      methodKind: 'uniform',
      trajectory: { hostSessionId: 7, trajectoryId: 1 },
    })
    expect(trajectory.trajectoryId).toBe(1)
    expect(events.map((stamped) => stamped.event)).toEqual([{ type: 'DiceRolled', record }])
    expect(ctx.pool.trajectories.map((t) => t.trajectoryId)).toEqual([2, 3])
    expect(ctx.room.state.turn?.lastRollId).toBe(record.rollId)
    expect(ctx.history.records).toEqual([record])
  })

  it('代理ロールなら、振った人はホスト（UC-16）', () => {
    const ctx = setup()
    ctx.room.skipTurn(hostDevice)

    const { record } = roll(ctx, hostDevice, hanakoOf(ctx), 0, { onBehalf: true })

    expect(record).toMatchObject({
      playerId: hanakoOf(ctx),
      playerName: 'はなこ',
      rolledBy: taroOf(ctx),
      rolledByName: 'たろう',
    })
  })

  it('取り消して振り直すと、前の記録を置き換え、統計からは外れる（R-17, H-5）', () => {
    const ctx = setup()
    const first = roll(ctx, hostDevice, taroOf(ctx), 0).record
    ctx.room.requestReroll(hostDevice)

    const second = roll(ctx, hostDevice, taroOf(ctx), 10_000).record

    expect(second.replaces).toBe(first.rollId)
    expect(RollHistory.stats(ctx.history, DiceCount.of(2)).totalRolls).toBe(1)
  })

  it('バッグ方式なら、出目生成器の方式の種類を記録する', () => {
    const ctx = setup({ method: BagMethod.create() })

    expect(roll(ctx, hostDevice, taroOf(ctx), 0).record.methodKind).toBe('bag')
  })

  describe('拒否するときは、出目生成器・軌跡プール・ルームを変えない', () => {
    function expectUntouched(ctx: Context, version: number) {
      expect(ctx.generator.bagRemainingCount).toBeNull()
      expect(ctx.pool.trajectories).toHaveLength(3)
      expect(ctx.room.state.version).toBe(version)
    }

    it('ルームの判定で拒否（手番でない）', () => {
      const ctx = setup({ method: BagMethod.create() })
      const { version } = ctx.room.state

      expectDomainError(() => roll(ctx, guestA, hanakoOf(ctx), 0), 'NOT_YOUR_TURN')
      expectUntouched(ctx, version)
    })

    it('オンラインのゲストの一部に軌跡が届いていなければ準備中（T-9）', () => {
      const ctx = setup({ method: BagMethod.create(), deliverTo: [guestA] })
      const { version } = ctx.room.state

      expectDomainError(() => roll(ctx, hostDevice, taroOf(ctx), 0), 'NOT_READY')
      expectUntouched(ctx, version)
    })

    it('バッグ方式で5個以上（O-1）', () => {
      const ctx = setup({ method: BagMethod.create(), diceCount: 5 })
      const { version } = ctx.room.state

      expectDomainError(() => roll(ctx, hostDevice, taroOf(ctx), 0), 'BAG_DICE_LIMIT')
      expectUntouched(ctx, version)
    })
  })

  it('オフラインのゲストは数えない（T-9）', () => {
    const ctx = setup({ deliverTo: [guestA] })

    expect(roll(ctx, hostDevice, taroOf(ctx), 0, { onlineGuests: [guestA] }).record).toBeDefined()
  })

  it('プールのダイス数がルームと違えば準備中（T-3）', () => {
    const ctx = setup()
    ctx.pool.changeDiceCount(DiceCount.of(3))

    expectDomainError(() => roll(ctx, hostDevice, taroOf(ctx), 0), 'NOT_READY')
  })
})

describe('ロール中（R-26）', () => {
  it('再生開始の待ち時間＋軌跡の長さ＋確定表示の時間が過ぎるまで、次のロールを拒否する', () => {
    const ctx = setup({ free: true })
    roll(ctx, guestA, hanakoOf(ctx), 1_000)
    const busyUntil = 1_000 + timing.startDelayMs + DURATION_MS + timing.settleMs

    expect(ctx.service.isRolling(busyUntil - 1)).toBe(true)
    expectDomainError(() => roll(ctx, hostDevice, taroOf(ctx), busyUntil - 1), 'ROLL_IN_PROGRESS')
    expect(ctx.pool.trajectories).toHaveLength(2)

    expect(ctx.service.isRolling(busyUntil)).toBe(false)
    expect(roll(ctx, hostDevice, taroOf(ctx), busyUntil).record.sequenceNo).toBe(2)
  })

  it('ソロは再生開始を待たない', () => {
    const ctx = setup({ solo: true })
    roll(ctx, hostDevice, taroOf(ctx), 0, { onlineGuests: [] })

    expect(ctx.service.isRolling(DURATION_MS + timing.settleMs - 1)).toBe(true)
    expect(ctx.service.isRolling(DURATION_MS + timing.settleMs)).toBe(false)
  })

  it('ルームの判定はロール中かどうかより先（同じ手番の2回目は ALREADY_ROLLED）', () => {
    const ctx = setup()
    roll(ctx, hostDevice, taroOf(ctx), 0)

    expectDomainError(() => roll(ctx, hostDevice, taroOf(ctx), 1), 'ALREADY_ROLLED')
  })
})

describe('RollService の作成', () => {
  it('時間は0以上の整数', () => {
    const ctx = setup()

    expectDomainError(
      () => new RollService({ ...ctx, timing: { startDelayMs: -1, settleMs: 0 } }),
      'INVALID_VALUE',
    )
    expectDomainError(
      () => new RollService({ ...ctx, timing: { startDelayMs: 0, settleMs: 0.5 } }),
      'INVALID_VALUE',
    )
  })
})

describe('複製への当てはめ', () => {
  it('ゲストがイベントを当てはめると、ルームと履歴の複製がホストと一致する', () => {
    const ctx = setup()
    const initialRoom = ctx.room.state
    const initialHistory = ctx.history
    const events: StampedRoomEvent[] = []

    events.push(...roll(ctx, hostDevice, taroOf(ctx), 0).events)
    events.push(...ctx.room.endTurn(hostDevice, taroOf(ctx)))
    events.push(...roll(ctx, guestA, hanakoOf(ctx), 10_000).events)

    const roomReplica = events.reduce(
      (state, stamped) => applyRoomEvent(state, stamped.event),
      initialRoom,
    )
    const historyReplica = events
      .map((stamped) => stamped.event)
      .filter(RollHistory.isHistoryEvent)
      .reduce(RollHistory.apply, initialHistory)

    expect(roomReplica).toEqual(ctx.room.state)
    expect(historyReplica).toEqual(ctx.history)
    expect(RollHistory.headHash(historyReplica)).toBe(RollHistory.headHash(ctx.history))
  })
})
