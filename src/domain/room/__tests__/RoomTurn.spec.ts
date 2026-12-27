import { beforeEach, describe, expect, it } from 'vitest'
import type { DeviceId } from '../../shared/DeviceId'
import { DiceCount } from '../../shared/DiceCount'
import type { PlayerId } from '../../shared/PlayerId'
import type { RollId } from '../../shared/RollId'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { rollDraft } from '../../history/__tests__/fixtures'
import { type HistoryState, RollHistory } from '../../history/RollHistory'
import type { RollRecord } from '../../history/RollRecord'
import { applyRoomEvent } from '../applyRoomEvent'
import type { Room } from '../Room'
import type { StampedRoomEvent } from '../RoomEvent'
import { guest, hostDevice, name, openRoom, primaryOf, rollIdGenerator } from './fixtures'

const guestA = guest(0xa)
const guestB = guest(0xb)

let nextRollId: () => RollId
let history: HistoryState

beforeEach(() => {
  nextRollId = rollIdGenerator()
  history = RollHistory.empty(openRoom().state.roomId)
})

/** ホスト（たろう）・はなこ・じろうの3人がいるルーム。`free` ならフリー、そうでなければ順番制で開始済み。 */
function startedRoom(params: { free?: boolean } = {}): Room {
  const room = openRoom({ hostName: 'たろう' })
  room.join(guestA, name('はなこ'))
  room.join(guestB, name('じろう'))
  if (params.free === true) {
    room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'free' })
  }
  room.startGame(hostDevice)

  return room
}

/**
 * RollService の流れで振る: `assertCanRoll` で確かめ、その結果どおりの記録を履歴で作り、
 * `markRolled` で記録して、返ったイベントを履歴に当てはめる。
 */
function roll(
  room: Room,
  actor: DeviceId,
  playerId: PlayerId,
  options: { onBehalf?: boolean } = {},
): { record: RollRecord; events: readonly StampedRoomEvent[] } {
  const allowed = room.assertCanRoll(actor, playerId, options)
  const record = RollHistory.createRecord(
    history,
    rollDraft({
      rollId: nextRollId(),
      playerId,
      rolledBy: allowed.rolledBy,
      round: allowed.round,
      replaces: allowed.replaces,
    }),
  )
  const events = applyToHistory(room.markRolled(actor, record, options))

  return { record, events }
}

/** ホストの流れどおり、ルームが返したイベントのうち履歴を変えるものを、ホストの履歴にも当てはめる。 */
function applyToHistory(events: readonly StampedRoomEvent[]): readonly StampedRoomEvent[] {
  for (const { event } of events) {
    if (RollHistory.isHistoryEvent(event)) {
      history = RollHistory.apply(history, event)
    }
  }

  return events
}

const taroOf = (room: Room) => primaryOf(room, hostDevice).playerId
const hanakoOf = (room: Room) => primaryOf(room, guestA).playerId
const jiroOf = (room: Room) => primaryOf(room, guestB).playerId

describe('ダイスを振る（assertCanRoll / markRolled）', () => {
  it('順番制の手番プレイヤーが振ると「ロール済み」になる', () => {
    const room = startedRoom()

    expect(room.assertCanRoll(hostDevice, taroOf(room))).toEqual({
      rolledBy: taroOf(room),
      round: 1,
      replaces: null,
    })
    const { record, events } = roll(room, hostDevice, taroOf(room))

    expect(events.map((stamped) => stamped.event)).toEqual([{ type: 'DiceRolled', record }])
    expect(room.state.turn).toMatchObject({ lastRollId: record.rollId, pendingRoll: null })
  })

  it('ゲーム開始前は振れない（R-24）', () => {
    const room = openRoom()

    expectDomainError(() => room.assertCanRoll(hostDevice, taroOf(room)), 'GAME_NOT_STARTED')
  })

  it('ほかの端末のプレイヤーとしては振れない（R-13）', () => {
    const room = startedRoom()

    expectDomainError(() => room.assertCanRoll(guestA, taroOf(room)), 'NOT_YOUR_PLAYER')
  })

  it('順番制では手番プレイヤーだけが振れる（R-7）', () => {
    const room = startedRoom()

    expectDomainError(() => room.assertCanRoll(guestA, hanakoOf(room)), 'NOT_YOUR_TURN')
  })

  it('順番制では1手番に1回だけ（R-8）', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))

    expectDomainError(() => room.assertCanRoll(hostDevice, taroOf(room)), 'ALREADY_ROLLED')
  })

  it('1台複数人なら、その端末の複製の手番に、その端末から振る', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.join(guestA, name('はなこ'))
    room.addPlayer(guestA)
    room.startGame(hostDevice)
    room.skipTurn(hostDevice)
    room.skipTurn(hostDevice)
    const duplicate = room.state.players.at(-1)!.playerId

    expect(roll(room, guestA, duplicate).record.playerId).toBe(duplicate)
  })

  describe('代理ロール（UC-16）', () => {
    it('ホストが手番プレイヤーの代わりに振る。振った人はホストの主プレイヤー', () => {
      const room = startedRoom()
      room.skipTurn(hostDevice)

      const { record } = roll(room, hostDevice, hanakoOf(room), { onBehalf: true })

      expect(record).toMatchObject({ playerId: hanakoOf(room), rolledBy: taroOf(room) })
      expect(room.state.turn?.lastRollId).toBe(record.rollId)
    })

    it('ホストだけ。手番プレイヤーの代わりだけ。フリーではできない', () => {
      const room = startedRoom()

      expectDomainError(
        () => room.assertCanRoll(guestA, taroOf(room), { onBehalf: true }),
        'FORBIDDEN',
      )
      expectDomainError(
        () => room.assertCanRoll(hostDevice, hanakoOf(room), { onBehalf: true }),
        'NOT_YOUR_TURN',
      )
      const free = startedRoom({ free: true })
      expectDomainError(
        () => free.assertCanRoll(hostDevice, hanakoOf(free), { onBehalf: true }),
        'FORBIDDEN',
      )
    })
  })

  describe('フリー', () => {
    it('どのプレイヤーでも、いつでも何回でも振れる。ラウンドはなく、手番も変わらない', () => {
      const room = startedRoom({ free: true })

      expect(roll(room, guestA, hanakoOf(room)).record.round).toBeNull()
      roll(room, guestA, hanakoOf(room))
      roll(room, hostDevice, taroOf(room))
      expect(room.state.turn).toBeNull()
    })

    it('自分の端末のプレイヤーとしてだけ振れる（R-13）', () => {
      const room = startedRoom({ free: true })

      expectDomainError(() => room.assertCanRoll(guestB, hanakoOf(room)), 'NOT_YOUR_PLAYER')
    })
  })

  it('記録が判定と合わなければ拒否し、状態を変えない', () => {
    const room = startedRoom()
    const version = room.state.version
    const base = RollHistory.createRecord(
      history,
      rollDraft({ rollId: nextRollId(), playerId: taroOf(room), rolledBy: taroOf(room) }),
    )

    for (const record of [
      { ...base, round: 2 },
      { ...base, round: null },
      { ...base, replaces: nextRollId() },
      { ...base, rolledBy: hanakoOf(room) },
    ]) {
      expectDomainError(() => room.markRolled(hostDevice, record), 'INVALID_VALUE')
    }
    expect(room.state.version).toBe(version)
  })

  it('ソロは開いてすぐ、手番を終えずに何度でも振れる（フリー。Q-59）', () => {
    const room = openRoom({ solo: true, hostName: 'たろう' })
    roll(room, hostDevice, taroOf(room))
    roll(room, hostDevice, taroOf(room))

    expect(room.assertCanRoll(hostDevice, taroOf(room))).toEqual({
      rolledBy: taroOf(room),
      round: null,
      replaces: null,
    })
  })

  it('ソロを順番制にすると、手番を終えるたびに自分に戻る', () => {
    const room = openRoom({ solo: true, hostName: 'たろう' })
    room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'ordered' })
    roll(room, hostDevice, taroOf(room))
    room.endTurn(hostDevice, taroOf(room))

    expect(room.assertCanRoll(hostDevice, taroOf(room))).toEqual({
      rolledBy: taroOf(room),
      round: 2,
      replaces: null,
    })
  })
})

describe('手番を終える（endTurn。UC-08）', () => {
  it('振った後に終えると、次のプレイヤーに移る', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))

    expect(room.endTurn(hostDevice, taroOf(room)).map((stamped) => stamped.event)).toEqual([
      {
        type: 'TurnPassed',
        fromPlayerId: taroOf(room),
        toPlayerId: hanakoOf(room),
        reason: 'ended',
        round: 1,
      },
    ])
    expect(room.state.turn).toMatchObject({
      currentPlayerId: hanakoOf(room),
      lastRollId: null,
      pendingRoll: null,
    })
  })

  it('振る前は終えられない', () => {
    const room = startedRoom()

    expectDomainError(() => room.endTurn(hostDevice, taroOf(room)), 'FORBIDDEN')
  })

  it('手番プレイヤーの端末だけ（R-9, R-13）', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))

    expectDomainError(() => room.endTurn(guestA, taroOf(room)), 'NOT_YOUR_PLAYER')
    expectDomainError(() => room.endTurn(guestA, hanakoOf(room)), 'NOT_YOUR_TURN')
  })

  it('ゲーム開始前とフリーではできない（R-9）', () => {
    const lobby = openRoom()
    expectDomainError(() => lobby.endTurn(hostDevice, taroOf(lobby)), 'GAME_NOT_STARTED')

    const free = startedRoom({ free: true })
    roll(free, hostDevice, taroOf(free))
    expectDomainError(() => free.endTurn(hostDevice, taroOf(free)), 'FORBIDDEN')
  })
})

describe('取り消して振り直す（requestReroll。UC-32, R-17）', () => {
  it('振り直すと、新しい記録が前の記録を置き換え、また「ロール済み」になる', () => {
    const room = startedRoom()
    const first = roll(room, hostDevice, taroOf(room)).record

    expect(room.requestReroll(hostDevice).map((stamped) => stamped.event)).toEqual([
      { type: 'RerollRequested', playerId: taroOf(room), rollId: first.rollId },
    ])
    expect(room.assertCanRoll(hostDevice, taroOf(room))).toEqual({
      rolledBy: taroOf(room),
      round: 1,
      replaces: first.rollId,
    })

    const second = roll(room, hostDevice, taroOf(room)).record
    expect(second.replaces).toBe(first.rollId)
    expect(room.state.turn).toMatchObject({ lastRollId: second.rollId, pendingRoll: null })
    expectDomainError(() => room.assertCanRoll(hostDevice, taroOf(room)), 'ALREADY_ROLLED')
  })

  it('振り直すまで手番を終えられない。ホストのスキップはできる', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))
    room.requestReroll(hostDevice)

    expectDomainError(() => room.endTurn(hostDevice, taroOf(room)), 'REROLL_REQUIRED')
    expect(room.skipTurn(hostDevice).map((stamped) => stamped.event.type)).toEqual(['TurnPassed'])
  })

  it('ホストが代理で振り直せる', () => {
    const room = startedRoom()
    room.skipTurn(hostDevice)
    const first = roll(room, guestA, hanakoOf(room)).record
    room.requestReroll(hostDevice)

    expect(roll(room, hostDevice, hanakoOf(room), { onBehalf: true }).record.replaces).toBe(
      first.rollId,
    )
  })

  it('ホストだけ。振った後、次の指示を出す前だけ', () => {
    const room = startedRoom()
    expectDomainError(() => room.requestReroll(hostDevice), 'FORBIDDEN')

    roll(room, hostDevice, taroOf(room))
    expectDomainError(() => room.requestReroll(guestA), 'FORBIDDEN')

    room.requestReroll(hostDevice)
    expectDomainError(() => room.requestReroll(hostDevice), 'FORBIDDEN')
    expectDomainError(() => room.grantExtraRoll(hostDevice), 'FORBIDDEN')
  })
})

describe('追加で振る（grantExtraRoll。UC-34, R-19）', () => {
  it('前の結果も有効なまま、もう1回振れる。振った後にまた指示できる', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))

    expect(room.grantExtraRoll(hostDevice).map((stamped) => stamped.event)).toEqual([
      { type: 'ExtraRollGranted', playerId: taroOf(room) },
    ])
    const extra = roll(room, hostDevice, taroOf(room)).record
    expect(extra.replaces).toBeNull()

    expect(room.grantExtraRoll(hostDevice)).toHaveLength(1)
  })

  it('振らずに手番を終えてもよい', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))
    room.grantExtraRoll(hostDevice)

    expect(room.endTurn(hostDevice, taroOf(room))).toHaveLength(1)
    expect(room.state.turn?.currentPlayerId).toBe(hanakoOf(room))
  })

  it('ホストだけ。振る前と、追加ロールを指示した後はできない', () => {
    const room = startedRoom()
    expectDomainError(() => room.grantExtraRoll(hostDevice), 'FORBIDDEN')

    roll(room, hostDevice, taroOf(room))
    expectDomainError(() => room.grantExtraRoll(guestA), 'FORBIDDEN')

    room.grantExtraRoll(hostDevice)
    expectDomainError(() => room.grantExtraRoll(hostDevice), 'FORBIDDEN')
    expectDomainError(() => room.requestReroll(hostDevice), 'FORBIDDEN')
  })
})

describe('手番を戻す（revertTurn。UC-33, R-18）', () => {
  it('振って終えた手番を戻すと、終える直前の「ロール済み」に戻る。その後は振り直しも指示できる', () => {
    const room = startedRoom()
    const first = roll(room, hostDevice, taroOf(room)).record
    room.endTurn(hostDevice, taroOf(room))

    expect(room.revertTurn(hostDevice).map((stamped) => stamped.event)).toEqual([
      {
        type: 'TurnReverted',
        fromPlayerId: hanakoOf(room),
        turn: {
          currentPlayerId: taroOf(room),
          round: 1,
          lastRollId: first.rollId,
          pendingRoll: null,
          previous: null,
        },
      },
    ])
    expectDomainError(() => room.assertCanRoll(hostDevice, taroOf(room)), 'ALREADY_ROLLED')
    expect(room.requestReroll(hostDevice)).toHaveLength(1)
  })

  it('スキップした手番も戻せる。振っていなかったなら「ロール待ち」に戻る', () => {
    const room = startedRoom()
    room.skipTurn(hostDevice)

    room.revertTurn(hostDevice)
    expect(room.state.turn).toMatchObject({ currentPlayerId: taroOf(room), lastRollId: null })
    expect(roll(room, hostDevice, taroOf(room)).record.round).toBe(1)
  })

  it('ラウンドも戻る', () => {
    const room = startedRoom()
    room.skipTurn(hostDevice)
    room.skipTurn(hostDevice)
    roll(room, guestB, jiroOf(room))
    room.endTurn(guestB, jiroOf(room))
    expect(room.state.turn).toMatchObject({ currentPlayerId: taroOf(room), round: 2 })

    room.revertTurn(hostDevice)
    expect(room.state.turn).toMatchObject({ currentPlayerId: jiroOf(room), round: 1 })
  })

  it('追加ロールを振らずに終えた手番は、「ロール済み」に戻る（追加ロールの権利は戻らない）', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))
    room.grantExtraRoll(hostDevice)
    room.endTurn(hostDevice, taroOf(room))

    room.revertTurn(hostDevice)
    expect(room.state.turn?.pendingRoll).toBeNull()
  })

  it('戻せるのは1つ前までで、新しい手番プレイヤーがまだ振っていない間だけ', () => {
    const room = startedRoom()
    expectDomainError(() => room.revertTurn(hostDevice), 'FORBIDDEN')

    room.skipTurn(hostDevice)
    room.skipTurn(hostDevice)
    room.revertTurn(hostDevice)
    expectDomainError(() => room.revertTurn(hostDevice), 'FORBIDDEN')

    room.skipTurn(hostDevice)
    roll(room, guestB, jiroOf(room))
    expectDomainError(() => room.revertTurn(hostDevice), 'FORBIDDEN')
  })

  it('戻す先のプレイヤーがいなくなったら戻せない', () => {
    const room = startedRoom()
    room.skipTurn(hostDevice)
    room.skipTurn(hostDevice)
    room.kick(hostDevice, guestA)

    expectDomainError(() => room.revertTurn(hostDevice), 'FORBIDDEN')
  })

  it('退室で移った手番は戻せない', () => {
    const room = startedRoom()
    room.skipTurn(hostDevice)
    room.kick(hostDevice, guestA)

    expectDomainError(() => room.revertTurn(hostDevice), 'FORBIDDEN')
  })

  it('ホストだけ', () => {
    const room = startedRoom()
    room.skipTurn(hostDevice)

    expectDomainError(() => room.revertTurn(guestA), 'FORBIDDEN')
  })
})

describe('履歴のリセット（resetHistory。UC-19, H-3）', () => {
  it('ホストが消す。ルームの状態は変わらず、version だけ進む', () => {
    const room = startedRoom()
    roll(room, hostDevice, taroOf(room))
    const before = room.state

    expect(room.resetHistory(hostDevice)).toEqual([
      { version: before.version + 1, event: { type: 'HistoryReset', resetBy: taroOf(room) } },
    ])
    expect(room.state).toEqual({ ...before, version: before.version + 1 })
  })

  it('ホストだけ', () => {
    expectDomainError(() => startedRoom().resetHistory(guestA), 'FORBIDDEN')
  })
})

describe('複製への当てはめ（手番とロール）', () => {
  it('返したイベントを順に当てはめると、ホストの状態と一致する', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.join(guestA, name('はなこ'))
    room.join(guestB, name('じろう'))
    const initial = room.state
    const events: StampedRoomEvent[] = []

    events.push(...room.startGame(hostDevice))
    events.push(...roll(room, hostDevice, taroOf(room)).events)
    events.push(...room.requestReroll(hostDevice))
    events.push(...roll(room, hostDevice, taroOf(room)).events)
    events.push(...room.grantExtraRoll(hostDevice))
    events.push(...room.endTurn(hostDevice, taroOf(room)))
    events.push(...room.revertTurn(hostDevice))
    events.push(...room.endTurn(hostDevice, taroOf(room)))
    events.push(...roll(room, hostDevice, hanakoOf(room), { onBehalf: true }).events)
    events.push(...room.endTurn(guestA, hanakoOf(room)))
    events.push(...room.skipTurn(hostDevice))
    events.push(...applyToHistory(room.resetHistory(hostDevice)))
    events.push(...roll(room, hostDevice, taroOf(room)).events)
    events.push(...room.kick(hostDevice, guestA))
    events.push(...room.endGame(hostDevice))

    const replica = events.reduce((state, stamped) => {
      expect(stamped.version).toBe(state.version + 1)

      return applyRoomEvent(state, stamped.event)
    }, initial)
    expect(replica).toEqual(room.state)

    // 同じイベントの列から、履歴の複製もホストと一致する
    const historyReplica = events
      .map((stamped) => stamped.event)
      .filter(RollHistory.isHistoryEvent)
      .reduce(RollHistory.apply, RollHistory.empty(room.state.roomId))
    expect(historyReplica).toEqual(history)
  })
})
