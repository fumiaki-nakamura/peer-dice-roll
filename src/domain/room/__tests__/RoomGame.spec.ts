import { describe, expect, it } from 'vitest'
import { DiceCount } from '../../shared/DiceCount'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { applyRoomEvent } from '../applyRoomEvent'
import type { Room } from '../Room'
import type { StampedRoomEvent } from '../RoomEvent'
import { guest, hostDevice, name, openRoom, primaryOf } from './fixtures'

const guestA = guest(0xa)
const guestB = guest(0xb)

/** ホスト（たろう）・はなこ・じろうの3人がいる、ゲーム開始前のルーム。 */
function roomOfThree(): Room {
  const room = openRoom({ hostName: 'たろう' })
  room.join(guestA, name('はなこ'))
  room.join(guestB, name('じろう'))

  return room
}

/** いまの手番プレイヤーの名前とラウンド。 */
function turnOf(room: Room): { name: string; round: number } | null {
  const { turn, players } = room.state
  if (turn === null) {
    return null
  }

  return {
    name: players.find((player) => player.playerId === turn.currentPlayerId)!.name,
    round: turn.round,
  }
}

describe('Room.startGame（UC-35）', () => {
  it('順番制なら、手番順の先頭のプレイヤーからラウンド1で始める（R-23）', () => {
    const room = roomOfThree()
    const [taro, hanako, jiro] = room.state.players.map((player) => player.playerId)
    room.reorder(hostDevice, [jiro!, taro!, hanako!])

    const events = room.startGame(hostDevice)

    expect(events.map((stamped) => stamped.event)).toEqual([
      { type: 'GameStarted', firstPlayerId: jiro },
    ])
    expect(room.state.phase).toBe('playing')
    expect(turnOf(room)).toEqual({ name: 'じろう', round: 1 })
  })

  it('フリーなら手番はない（R-5）', () => {
    const room = roomOfThree()
    room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'free' })

    expect(room.startGame(hostDevice).map((stamped) => stamped.event)).toEqual([
      { type: 'GameStarted', firstPlayerId: null },
    ])
    expect(room.state.turn).toBeNull()
  })

  it('ホストだけ。ゲーム中（ソロを含む）はできない', () => {
    const room = roomOfThree()

    expectDomainError(() => room.startGame(guestA), 'FORBIDDEN')
    room.startGame(hostDevice)
    expectDomainError(() => room.startGame(hostDevice), 'GAME_IN_PROGRESS')
    expectDomainError(() => openRoom({ solo: true }).startGame(hostDevice), 'GAME_IN_PROGRESS')
  })
})

describe('Room.endGame（UC-36）', () => {
  it('手番をなくし、ゲーム開始前に戻る（R-23）', () => {
    const room = roomOfThree()
    room.startGame(hostDevice)

    expect(room.endGame(hostDevice).map((stamped) => stamped.event)).toEqual([
      { type: 'GameEnded' },
    ])
    expect(room.state.phase).toBe('lobby')
    expect(room.state.turn).toBeNull()
  })

  it('終えた後は、ゲーム中に外された端末も入り直せる（R-21）', () => {
    const room = roomOfThree()
    room.startGame(hostDevice)
    room.kick(hostDevice, guestA)
    room.endGame(hostDevice)

    expect(room.join(guestA, name('はなこ')).map((stamped) => stamped.event.type)).toEqual([
      'DeviceJoined',
    ])
  })

  it('ホストだけ。ゲーム開始前はできない。ソロにはない（Q-51）', () => {
    const room = roomOfThree()

    expectDomainError(() => room.endGame(hostDevice), 'GAME_NOT_STARTED')
    room.startGame(hostDevice)
    expectDomainError(() => room.endGame(guestA), 'FORBIDDEN')
    expectDomainError(() => openRoom({ solo: true }).endGame(hostDevice), 'FORBIDDEN')
  })
})

describe('Room.skipTurn（UC-15）', () => {
  it('手番を次のプレイヤーに移す。最後から先頭に戻ったらラウンドを1増やす', () => {
    const room = roomOfThree()
    room.startGame(hostDevice)

    const events = room.skipTurn(hostDevice)

    expect(events.map((stamped) => stamped.event)).toEqual([
      {
        type: 'TurnPassed',
        fromPlayerId: primaryOf(room, hostDevice).playerId,
        toPlayerId: primaryOf(room, guestA).playerId,
        reason: 'skipped',
        round: 1,
      },
    ])
    room.skipTurn(hostDevice)
    expect(turnOf(room)).toEqual({ name: 'じろう', round: 1 })
    room.skipTurn(hostDevice)
    expect(turnOf(room)).toEqual({ name: 'たろう', round: 2 })
  })

  it('オフラインのプレイヤーにも手番は回る（戻るまで待つか、ホストがスキップする）', () => {
    const room = roomOfThree()
    room.changePresence(guestA, 'offline')
    room.startGame(hostDevice)

    room.skipTurn(hostDevice)
    expect(turnOf(room)).toEqual({ name: 'はなこ', round: 1 })
  })

  it('プレイヤーが1人なら、自分に戻ってラウンドが増える', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.startGame(hostDevice)

    room.skipTurn(hostDevice)
    expect(turnOf(room)).toEqual({ name: 'たろう', round: 2 })
  })

  it('ホストだけ。ゲーム開始前とフリーではできない（R-9）', () => {
    const room = roomOfThree()
    expectDomainError(() => room.skipTurn(hostDevice), 'GAME_NOT_STARTED')

    room.startGame(hostDevice)
    expectDomainError(() => room.skipTurn(guestA), 'FORBIDDEN')

    const free = roomOfThree()
    free.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'free' })
    free.startGame(hostDevice)
    expectDomainError(() => free.skipTurn(hostDevice), 'FORBIDDEN')
  })
})

describe('手番プレイヤーの強制退室（R-6）', () => {
  it('先に手番を次のプレイヤーに移してから、端末を外す', () => {
    const room = roomOfThree()
    room.startGame(hostDevice)
    room.skipTurn(hostDevice)
    const hanako = primaryOf(room, guestA)
    const jiro = primaryOf(room, guestB)

    const events = room.kick(hostDevice, guestA)

    expect(events.map((stamped) => stamped.event)).toEqual([
      {
        type: 'TurnPassed',
        fromPlayerId: hanako.playerId,
        toPlayerId: jiro.playerId,
        reason: 'left',
        round: 1,
      },
      { type: 'DeviceLeft', deviceId: guestA, playerIds: [hanako.playerId], reason: 'kicked' },
    ])
    expect(turnOf(room)).toEqual({ name: 'じろう', round: 1 })
  })

  it('同じ端末のプレイヤーは飛ばす', () => {
    const room = roomOfThree()
    room.addPlayer(guestA)
    const [taro, hanako, jiro, hanako2] = room.state.players.map((player) => player.playerId)
    room.reorder(hostDevice, [taro!, hanako!, hanako2!, jiro!])
    room.startGame(hostDevice)
    room.skipTurn(hostDevice)

    room.kick(hostDevice, guestA)
    expect(turnOf(room)).toEqual({ name: 'じろう', round: 1 })
  })

  it('手番順の最後のプレイヤーなら、先頭に戻ってラウンドを1増やす', () => {
    const room = roomOfThree()
    room.startGame(hostDevice)
    room.skipTurn(hostDevice)
    room.skipTurn(hostDevice)

    room.kick(hostDevice, guestB)
    expect(turnOf(room)).toEqual({ name: 'たろう', round: 2 })
  })

  it('手番を持っていない端末なら、手番は変わらない', () => {
    const room = roomOfThree()
    room.startGame(hostDevice)

    expect(room.kick(hostDevice, guestB).map((stamped) => stamped.event.type)).toEqual([
      'DeviceLeft',
    ])
    expect(turnOf(room)).toEqual({ name: 'たろう', round: 1 })
  })
})

describe('ソロで進行ルールを切り替える（R-16）', () => {
  it('順番制にしたら手番順の先頭から始め、フリーに戻したら手番をなくす（ソロの既定はフリー。Q-59）', () => {
    const room = openRoom({ solo: true, hostName: 'たろう' })
    expect(room.state.turn).toBeNull()

    room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'ordered' })
    expect(turnOf(room)).toEqual({ name: 'たろう', round: 1 })

    room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'free' })
    expect(room.state.turn).toBeNull()
  })

  it('ダイス数だけを変えても、手番はそのまま', () => {
    const room = openRoom({ solo: true, hostName: 'たろう' })
    room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'ordered' })
    room.skipTurn(hostDevice)

    room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(3), turnRule: 'ordered' })
    expect(turnOf(room)).toEqual({ name: 'たろう', round: 2 })
  })
})

describe('複製への当てはめ（ゲームの流れ）', () => {
  it('返したイベントを順に当てはめると、ホストの状態と一致する', () => {
    const room = roomOfThree()
    const initial = room.state
    const events: StampedRoomEvent[] = []

    events.push(...room.addPlayer(guestA))
    events.push(...room.startGame(hostDevice))
    events.push(...room.skipTurn(hostDevice))
    events.push(...room.changePresence(guestB, 'offline'))
    events.push(...room.kick(hostDevice, guestA))
    events.push(...room.join(guestB, name('じろう')))
    events.push(...room.skipTurn(hostDevice))
    events.push(...room.endGame(hostDevice))

    const replica = events.reduce((state, stamped) => {
      expect(stamped.version).toBe(state.version + 1)

      return applyRoomEvent(state, stamped.event)
    }, initial)

    expect(replica).toEqual(room.state)
  })
})
