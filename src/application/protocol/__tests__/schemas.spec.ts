import * as v from 'valibot'
import { describe, expect, it } from 'vitest'
import { rollDraft } from '../../../domain/history/__tests__/fixtures'
import { type HistoryState, RollHistory } from '../../../domain/history/RollHistory'
import {
  guest,
  hostDevice,
  name,
  openRoom,
  primaryOf,
  rollIdGenerator,
} from '../../../domain/room/__tests__/fixtures'
import type { Room } from '../../../domain/room/Room'
import type { RoomEvent, StampedRoomEvent } from '../../../domain/room/RoomEvent'
import type { RoomState } from '../../../domain/room/RoomState'
import { DiceCount } from '../../../domain/shared/DiceCount'
import type { PlayerId } from '../../../domain/shared/PlayerId'
import {
  historyStateSchema,
  roomStateSchema,
  stampedRoomEventSchema,
  roomIdSchema,
} from '../domainSchemas'
import { guestMessageSchemas, guestRequestSchemas, hostMessageSchemas } from '../messages'

const guestA = guest(0xa)
const guestB = guest(0xb)

/** 通信を通したのと同じく、型の情報や凍結を落とす。 */
function overTheWire<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value))
}

/** ドメインの操作で、全種類のイベントを含む列を作る。 */
function scenario(): { room: Room; history: HistoryState; events: StampedRoomEvent[] } {
  const room = openRoom({ hostName: 'たろう' })
  let history = RollHistory.empty(room.state.roomId)
  const nextRollId = rollIdGenerator()
  const events: StampedRoomEvent[] = []
  const record = (stamped: readonly StampedRoomEvent[]) => {
    for (const { event } of stamped) {
      if (RollHistory.isHistoryEvent(event)) {
        history = RollHistory.apply(history, event)
      }
    }
    events.push(...stamped)
  }
  const roll = (actor = hostDevice, playerId?: PlayerId) => {
    const target = playerId ?? primaryOf(room, actor).playerId
    const permit = room.assertCanRoll(actor, target)
    record(
      room.markRolled(
        actor,
        RollHistory.createRecord(
          history,
          rollDraft({ rollId: nextRollId(), playerId: target, ...permit }),
        ),
      ),
    )
  }

  record(room.join(guestA, name('はなこ')))
  record(room.join(guestB, name('じろう')))
  record(room.addPlayer(guestA))
  record(room.removePlayer(guestA, room.state.players.at(-1)!.playerId))
  record(room.rename(guestA, primaryOf(room, guestA).playerId, name('はな')))
  record(room.changePresence(guestB, 'offline'))
  record(room.join(guestB, name('じろう')))
  record(
    room.reorder(
      hostDevice,
      room.state.players.map((p) => p.playerId),
    ),
  )
  record(room.reorder(hostDevice, room.state.players.map((p) => p.playerId).reverse()))
  record(room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'ordered' }))
  record(room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(3), turnRule: 'ordered' }))
  record(room.changeHistoryVisibility(hostDevice, 'always'))
  record(room.changeOutcomeMethod(hostDevice, 'bag'))
  record(room.changeOutcomeMethod(hostDevice, 'hybrid'))
  record(room.startGame(hostDevice))
  record(room.skipTurn(hostDevice))
  record(room.skipTurn(hostDevice))
  roll()
  record(room.requestReroll(hostDevice))
  roll()
  record(room.grantExtraRoll(hostDevice))
  record(room.endTurn(hostDevice, primaryOf(room, hostDevice).playerId))
  record(room.revertTurn(hostDevice))
  record(room.resetHistory(hostDevice))
  record(room.kick(hostDevice, guestB))
  record(room.endGame(hostDevice))

  return { room, history, events }
}

const ALL_EVENT_TYPES: readonly RoomEvent['type'][] = [
  'DeviceJoined',
  'DeviceRejoined',
  'DeviceLeft',
  'PlayerAdded',
  'PlayerRemoved',
  'PlayerRenamed',
  'PresenceChanged',
  'TurnOrderChanged',
  'DiceSettingsChanged',
  'HistoryVisibilityChanged',
  'OutcomeMethodChanged',
  'GameStarted',
  'GameEnded',
  'TurnPassed',
  'RerollRequested',
  'ExtraRollGranted',
  'TurnReverted',
  'DiceRolled',
  'HistoryReset',
]

describe('ドメインの状態とイベントのスキーマ', () => {
  const { room, history, events } = scenario()

  it('シナリオが全種類のイベントを含む', () => {
    expect(new Set(events.map((stamped) => stamped.event.type))).toEqual(new Set(ALL_EVENT_TYPES))
  })

  it('どのイベントも、通信を通した後に読み戻すと元と一致する', () => {
    for (const stamped of events) {
      expect(v.parse(stampedRoomEventSchema, overTheWire(stamped))).toEqual(stamped)
    }
  })

  it('ロール記録の出目は、読み戻した後も凍結している', () => {
    const rolled = events.find((stamped) => stamped.event.type === 'DiceRolled')!
    const parsed = v.parse(stampedRoomEventSchema, overTheWire(rolled))

    expect(parsed.event.type === 'DiceRolled' && Object.isFrozen(parsed.event.record.outcome)).toBe(
      true,
    )
  })

  it('ルームの状態と履歴も、読み戻すと元と一致する', () => {
    // 履歴はリセット済みなので、記録のある履歴も確かめる
    let withRecords = RollHistory.empty(room.state.roomId)
    for (const stamped of events) {
      if (stamped.event.type === 'DiceRolled') {
        withRecords = RollHistory.apply(withRecords, stamped.event)
      }
    }

    expect(v.parse(roomStateSchema, overTheWire(room.state))).toEqual(room.state)
    expect(v.parse(historyStateSchema, overTheWire(history))).toEqual(history)
    expect(v.parse(historyStateSchema, overTheWire(withRecords))).toEqual(withRecords)
  })

  it('知らない項目は落とす', () => {
    const parsed = v.parse(roomStateSchema, { ...(overTheWire(room.state) as object), extra: 1 })

    expect(parsed).toEqual(room.state)
  })

  describe('不正な値は拒否する', () => {
    const state = overTheWire(room.state) as RoomState
    const rolled = overTheWire(events.find((s) => s.event.type === 'DiceRolled')!) as {
      version: number
      event: { record: { outcome: { faces: number[] }; playerName: string } }
    }

    it.each<[string, unknown]>([
      ['大文字の UUID（正規化していない）', { ...state, roomId: state.roomId.toUpperCase() }],
      ['負の version', { ...state, version: -1 }],
      ['知らないゲームの段階', { ...state, phase: 'paused' }],
      ['範囲外のダイス数', { ...state, diceSettings: { ...state.diceSettings, diceCount: 11 } }],
    ])('ルームの状態: %s', (_, value) => {
      expect(v.safeParse(roomStateSchema, value).success).toBe(false)
    })

    it.each<[string, unknown]>([
      ['知らない種類', { version: 1, event: { type: 'Unknown' } }],
      ['version が0', { ...rolled, version: 0 }],
      [
        '範囲外の出目',
        {
          ...rolled,
          event: { ...rolled.event, record: { ...rolled.event.record, outcome: { faces: [7] } } },
        },
      ],
      [
        '出目が0個',
        {
          ...rolled,
          event: { ...rolled.event, record: { ...rolled.event.record, outcome: { faces: [] } } },
        },
      ],
      [
        '前後に空白のある名前（正規化していない）',
        {
          ...rolled,
          event: { ...rolled.event, record: { ...rolled.event.record, playerName: ' たろう' } },
        },
      ],
    ])('イベント: %s', (_, value) => {
      expect(v.safeParse(stampedRoomEventSchema, value).success).toBe(false)
    })
  })

  it('出力の型がドメインの型に合わないスキーマは、型エラーになる', () => {
    // @ts-expect-error ルームの状態の項目が足りない
    const incomplete: v.GenericSchema<unknown, RoomState> = v.object({ roomId: roomIdSchema })

    expect(incomplete).toBeDefined()
  })
})

describe('メッセージのスキーマ', () => {
  const { room, history, events } = scenario()
  const hashes = { stateHash: '0123456789abcdef', historyHash: 'fedcba9876543210' }
  const snapshot = {
    hostSessionId: 7,
    room: room.state,
    history: { full: true, state: history },
    hashes,
    ready: false,
  }

  it('hello: 名前は中身を確かめずに通す（ホストが INVALID_NAME で拒否する）。長すぎるものだけ拒否する', () => {
    const hello = {
      deviceId: guestA,
      name: '',
      formatVersion: 1,
      lastVersion: null,
      historyCursor: null,
      cachedTrajectories: null,
    }

    expect(v.parse(guestRequestSchemas.hello.input, hello)).toEqual(hello)
    expect(
      v.safeParse(guestRequestSchemas.hello.input, { ...hello, name: 'あ'.repeat(257) }).success,
    ).toBe(false)
  })

  it('hello の応答: 状態全体か、拒否理由のコード', () => {
    expect(v.parse(guestRequestSchemas.hello.output, overTheWire({ ok: true, snapshot }))).toEqual({
      ok: true,
      snapshot,
    })
    expect(
      v.parse(guestRequestSchemas.hello.output, { ok: false, reason: 'GAME_IN_PROGRESS' }),
    ).toEqual({ ok: false, reason: 'GAME_IN_PROGRESS' })
    expect(
      v.safeParse(guestRequestSchemas.hello.output, { ok: false, reason: 'UNKNOWN' }).success,
    ).toBe(false)
  })

  it('command: 6種類のコマンド', () => {
    const playerId = primaryOf(room, guestA).playerId
    for (const command of [
      { type: 'AddPlayer' },
      { type: 'RemovePlayer', playerId },
      { type: 'Rename', playerId, name: 'はなこ' },
      { type: 'RequestRoll', playerId },
      { type: 'EndTurn', playerId },
      { type: 'Leave' },
    ]) {
      expect(v.parse(guestRequestSchemas.command.input, command)).toEqual(command)
    }
    expect(v.safeParse(guestRequestSchemas.command.input, { type: 'KickAll' }).success).toBe(false)
  })

  it('catchUp の応答: 足りないイベントか、全量', () => {
    const missing = events.slice(0, 3).map((stamped) => ({ ...stamped, hashes }))

    expect(
      v.parse(guestRequestSchemas.catchUp.output, overTheWire({ full: false, events: missing })),
    ).toEqual({ full: false, events: missing })
    expect(
      v.parse(guestRequestSchemas.catchUp.output, overTheWire({ full: true, snapshot })),
    ).toEqual({ full: true, snapshot })
  })

  it('履歴の差分', () => {
    const diff = { ...snapshot, history: { full: false, afterSequenceNo: 0, records: [] } }

    expect(v.parse(guestRequestSchemas.fullResync.output, diff)).toEqual(diff)
  })

  it('軌跡は ArrayBuffer だけ（通信を通すと必ず ArrayBuffer で届く）', () => {
    expect(v.safeParse(hostMessageSchemas.trajectory, new ArrayBuffer(8)).success).toBe(true)
    expect(v.safeParse(hostMessageSchemas.trajectory, new Uint8Array(8)).success).toBe(false)
  })

  it('一方向のメッセージ', () => {
    expect(
      v.parse(guestMessageSchemas.trajectoryAck, { hostSessionId: 7, trajectoryId: 1 }),
    ).toEqual({ hostSessionId: 7, trajectoryId: 1 })
    expect(v.parse(hostMessageSchemas.readiness, { ready: true })).toEqual({ ready: true })
    expect(v.parse(hostMessageSchemas.heartbeat, { version: 3, hashes, ready: true })).toEqual({
      version: 3,
      hashes,
      ready: true,
    })
    expect(v.parse(hostMessageSchemas.notice, { notice: 'kicked' })).toEqual({ notice: 'kicked' })
    expect(v.safeParse(hostMessageSchemas.notice, { notice: 'bye' }).success).toBe(false)
  })
})
