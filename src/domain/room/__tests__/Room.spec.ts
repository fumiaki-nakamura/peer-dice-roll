import { describe, expect, it } from 'vitest'
import { DiceCount } from '../../shared/DiceCount'
import { PlayerId } from '../../shared/PlayerId'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { applyRoomEvent } from '../applyRoomEvent'
import { Room } from '../Room'
import type { StampedRoomEvent } from '../RoomEvent'
import { isHistoryHidden } from '../RoomState'
import { guest, hostDevice, name, namesOf, openRoom, primaryOf, restoreWith } from './fixtures'

const guestA = guest(0xa)
const guestB = guest(0xb)

/** ホストがゲームを開始したルーム（同じものを返す）。 */
function playing(room: Room): Room {
  room.startGame(hostDevice)

  return room
}

describe('Room.open', () => {
  it('ホスト端末と主プレイヤーが入った、ゲーム開始前のルームを開く', () => {
    const { state } = openRoom({ hostName: 'たろう' })

    expect(state.phase).toBe('lobby')
    expect(state.solo).toBe(false)
    expect(state.devices).toEqual([{ deviceId: hostDevice, presence: 'online' }])
    expect(state.players).toEqual([
      { playerId: expect.any(String), deviceId: hostDevice, name: 'たろう', isPrimary: true },
    ])
    expect(state.turn).toBeNull()
    expect(state.diceSettings).toEqual({ diceCount: 2, turnRule: 'ordered' })
    expect(state.historyVisibility).toBe('afterGame')
    expect(state.version).toBe(0)
  })

  it('ソロは開いた時点でゲーム中で（R-24）、進行ルールはフリー（Q-59）', () => {
    const room = openRoom({ solo: true })

    expect(room.state.phase).toBe('playing')
    expect(room.state.historyVisibility).toBe('always')
    expect(room.state.diceSettings).toEqual({ diceCount: 2, turnRule: 'free' })
    expect(room.state.turn).toBeNull()
  })
})

describe('Room.restore', () => {
  it('保存した状態から作り直し、続きの操作ができる', () => {
    const original = openRoom()
    original.join(guestA, name('はなこ'))

    const room = restoreWith(original, {})
    room.addPlayer(guestA)

    expect(room.state.version).toBe(2)
    expect(namesOf(room, guestA)).toEqual(['はなこ', 'はなこ(2)'])
  })
})

describe('Room.join', () => {
  it('新しい端末が入室し、主プレイヤーが手番順の最後に入る', () => {
    const room = openRoom()

    const events = room.join(guestA, name('はなこ'))

    expect(events).toEqual([
      {
        version: 1,
        event: {
          type: 'DeviceJoined',
          deviceId: guestA,
          player: {
            playerId: expect.any(String),
            deviceId: guestA,
            name: 'はなこ',
            isPrimary: true,
          },
        },
      },
    ])
    expect(room.state.devices.at(-1)).toEqual({ deviceId: guestA, presence: 'online' })
    expect(room.state.players.map((player) => player.name)).toEqual(['ホスト', 'はなこ'])
  })

  it('端末は10台まで（R-1）', () => {
    const room = openRoom()
    for (let n = 1; n <= 9; n++) {
      room.join(guest(n), name(`ゲスト${n}`))
    }

    expectDomainError(() => room.join(guest(10), name('11台目')), 'ROOM_FULL')
  })

  it('プレイヤーが10人なら、新しい端末は入れない（R-1）', () => {
    const room = openRoom()
    for (let n = 1; n <= 9; n++) {
      room.addPlayer(hostDevice)
    }

    expectDomainError(() => room.join(guestA, name('はなこ')), 'ROOM_FULL')
  })

  it('ゲーム中は新しい端末は入れない（R-21）', () => {
    expectDomainError(() => playing(openRoom()).join(guestA, name('はなこ')), 'GAME_IN_PROGRESS')
  })

  describe('ルームにいる端末（R-2）', () => {
    it('オフラインなら復帰として扱い、複製を含むプレイヤー全員を戻す。名前は使わない', () => {
      const room = openRoom()
      room.join(guestA, name('はなこ'))
      room.addPlayer(guestA)
      room.changePresence(guestA, 'offline')
      const players = room.state.players

      const events = room.join(guestA, name('別の名前'))

      expect(events.map((stamped) => stamped.event)).toEqual([
        { type: 'DeviceRejoined', deviceId: guestA },
      ])
      expect(room.state.devices.find((d) => d.deviceId === guestA)?.presence).toBe('online')
      expect(room.state.players).toEqual(players)
    })

    it('ゲーム中でも復帰できる（R-21）', () => {
      const lobby = openRoom()
      lobby.join(guestA, name('はなこ'))
      lobby.changePresence(guestA, 'offline')
      const room = playing(lobby)

      expect(room.join(guestA, name('はなこ')).map((stamped) => stamped.event.type)).toEqual([
        'DeviceRejoined',
      ])
    })

    it('すでにオンラインなら何もしない', () => {
      const room = openRoom()
      room.join(guestA, name('はなこ'))

      expect(room.join(guestA, name('はなこ'))).toEqual([])
      expect(room.state.version).toBe(1)
    })
  })
})

describe('Room.addPlayer（複製）', () => {
  it('主プレイヤーの名前に (n) を付け、手番順の最後に入れる（R-14, R-15）', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.join(guestA, name('はなこ'))

    room.addPlayer(hostDevice)
    room.addPlayer(hostDevice)

    expect(room.state.players.map((player) => player.name)).toEqual([
      'たろう',
      'はなこ',
      'たろう(2)',
      'たろう(3)',
    ])
    expect(room.state.players.at(-1)?.isPrimary).toBe(false)
  })

  it('外した複製の番号は、次の複製で使う（R-14）', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.addPlayer(hostDevice)
    room.addPlayer(hostDevice)
    const second = room.state.players.find((player) => player.name === 'たろう(2)')!

    room.removePlayer(hostDevice, second.playerId)
    room.addPlayer(hostDevice)

    expect(namesOf(room, hostDevice)).toEqual(['たろう', 'たろう(3)', 'たろう(2)'])
  })

  it('ゲストも複製できる。番号は端末ごとに数える', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.join(guestA, name('たろう'))
    room.addPlayer(hostDevice)

    room.addPlayer(guestA)

    expect(namesOf(room, guestA)).toEqual(['たろう', 'たろう(2)'])
  })

  it('プレイヤーは10人まで（R-1）', () => {
    const room = openRoom()
    for (let n = 1; n <= 9; n++) {
      room.addPlayer(hostDevice)
    }

    expectDomainError(() => room.addPlayer(hostDevice), 'ROOM_FULL')
  })

  it('ゲーム中はできない（R-20）', () => {
    expectDomainError(() => playing(openRoom()).addPlayer(hostDevice), 'GAME_IN_PROGRESS')
  })

  it('ルームにいない端末はできない', () => {
    expectDomainError(() => openRoom().addPlayer(guestA), 'NOT_JOINED')
  })
})

describe('Room.removePlayer', () => {
  it('自分の端末の複製を外す', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.addPlayer(hostDevice)
    const duplicate = room.state.players.at(-1)!

    const events = room.removePlayer(hostDevice, duplicate.playerId)

    expect(events.map((stamped) => stamped.event)).toEqual([
      { type: 'PlayerRemoved', playerId: duplicate.playerId },
    ])
    expect(namesOf(room, hostDevice)).toEqual(['たろう'])
  })

  it('主プレイヤーは外せない（R-12）', () => {
    const room = openRoom()

    expectDomainError(
      () => room.removePlayer(hostDevice, primaryOf(room, hostDevice).playerId),
      'FORBIDDEN',
    )
  })

  it('ほかの端末のプレイヤーは外せない。ホストでも同じ（R-13）', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))
    room.addPlayer(guestA)
    const duplicate = room.state.players.at(-1)!

    expectDomainError(() => room.removePlayer(hostDevice, duplicate.playerId), 'NOT_YOUR_PLAYER')
    expectDomainError(
      () => room.removePlayer(guestA, PlayerId.of('0000000e-0000-4000-8000-0000000000ff')),
      'NOT_YOUR_PLAYER',
    )
  })

  it('ゲーム中はできない（R-20）', () => {
    const lobby = openRoom()
    lobby.addPlayer(hostDevice)
    const room = playing(lobby)

    expectDomainError(
      () => room.removePlayer(hostDevice, room.state.players.at(-1)!.playerId),
      'GAME_IN_PROGRESS',
    )
  })
})

describe('Room.rename', () => {
  it('自分の端末のプレイヤーを改名する。ゲーム中もできる', () => {
    const room = playing(openRoom({ hostName: 'たろう' }))
    const host = primaryOf(room, hostDevice)

    const events = room.rename(hostDevice, host.playerId, name('じろう'))

    expect(events.map((stamped) => stamped.event)).toEqual([
      { type: 'PlayerRenamed', playerId: host.playerId, name: 'じろう' },
    ])
    expect(namesOf(room, hostDevice)).toEqual(['じろう'])
  })

  it('主プレイヤーを改名しても、複製の名前は変わらない（R-14）', () => {
    const room = openRoom({ hostName: 'たろう' })
    room.addPlayer(hostDevice)

    room.rename(hostDevice, primaryOf(room, hostDevice).playerId, name('じろう'))

    expect(namesOf(room, hostDevice)).toEqual(['じろう', 'たろう(2)'])
  })

  it('同じ名前なら何もしない', () => {
    const room = openRoom({ hostName: 'たろう' })

    expect(room.rename(hostDevice, primaryOf(room, hostDevice).playerId, name('たろう'))).toEqual(
      [],
    )
  })

  it('ほかの端末のプレイヤーは改名できない。ホストでも同じ（R-13）', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))

    expectDomainError(
      () => room.rename(hostDevice, primaryOf(room, guestA).playerId, name('x')),
      'NOT_YOUR_PLAYER',
    )
  })
})

describe('Room.leave', () => {
  it('ゲストが退出すると、その端末のプレイヤー全員が抜ける', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))
    room.addPlayer(guestA)
    const playerIds = room.state.players
      .filter((player) => player.deviceId === guestA)
      .map((player) => player.playerId)

    const events = room.leave(guestA)

    expect(events.map((stamped) => stamped.event)).toEqual([
      { type: 'DeviceLeft', deviceId: guestA, playerIds, reason: 'left' },
    ])
    expect(room.state.devices.map((device) => device.deviceId)).toEqual([hostDevice])
    expect(room.state.players).toHaveLength(1)
  })

  it('ホストは退出できない（R-4）', () => {
    expectDomainError(() => openRoom().leave(hostDevice), 'FORBIDDEN')
  })

  it('ゲーム中は退出できない（R-20）', () => {
    const lobby = openRoom()
    lobby.join(guestA, name('はなこ'))

    expectDomainError(() => playing(lobby).leave(guestA), 'GAME_IN_PROGRESS')
  })
})

describe('Room.kick', () => {
  it('ホストがゲスト端末を外す。ゲーム中もできる', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))
    const hanako = primaryOf(room, guestA)
    playing(room)

    const events = room.kick(hostDevice, guestA)

    expect(events.map((stamped) => stamped.event)).toEqual([
      { type: 'DeviceLeft', deviceId: guestA, playerIds: [hanako.playerId], reason: 'kicked' },
    ])
    expect(room.state.devices.map((device) => device.deviceId)).toEqual([hostDevice])
  })

  it('ゲーム中に外された端末は、ゲームが終わるまで戻れない（R-21）', () => {
    const lobby = openRoom()
    lobby.join(guestA, name('はなこ'))
    const room = playing(lobby)
    room.kick(hostDevice, guestA)

    expectDomainError(() => room.join(guestA, name('はなこ')), 'GAME_IN_PROGRESS')
  })

  it('ホスト以外は外せない（R-10）', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))
    room.join(guestB, name('じろう'))

    expectDomainError(() => room.kick(guestA, guestB), 'FORBIDDEN')
  })

  it('ホスト端末は外せない（R-4）', () => {
    expectDomainError(() => openRoom().kick(hostDevice, hostDevice), 'FORBIDDEN')
  })

  it('ルームにいない端末は外せない', () => {
    expectDomainError(() => openRoom().kick(hostDevice, guestA), 'NOT_JOINED')
  })
})

describe('Room.changePresence', () => {
  it('ゲスト端末の接続状態を変える。同じ状態なら何もしない', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))

    expect(room.changePresence(guestA, 'offline').map((stamped) => stamped.event)).toEqual([
      { type: 'PresenceChanged', deviceId: guestA, presence: 'offline' },
    ])
    expect(room.changePresence(guestA, 'offline')).toEqual([])
  })

  it('ホスト端末の在室状態は変えられない', () => {
    expectDomainError(() => openRoom().changePresence(hostDevice, 'offline'), 'FORBIDDEN')
  })

  it('ルームにいない端末は変えられない', () => {
    expectDomainError(() => openRoom().changePresence(guestA, 'offline'), 'NOT_JOINED')
  })
})

describe('Room.reorder', () => {
  function roomWithThreePlayers() {
    const room = openRoom({ hostName: 'たろう' })
    room.join(guestA, name('はなこ'))
    room.join(guestB, name('じろう'))

    return room
  }

  it('ホストが手番順を並び替える', () => {
    const room = roomWithThreePlayers()
    const [taro, hanako, jiro] = room.state.players.map((player) => player.playerId)

    const events = room.reorder(hostDevice, [jiro!, taro!, hanako!])

    expect(events.map((stamped) => stamped.event)).toEqual([
      { type: 'TurnOrderChanged', playerIds: [jiro, taro, hanako] },
    ])
    expect(room.state.players.map((player) => player.name)).toEqual(['じろう', 'たろう', 'はなこ'])
  })

  it('同じ順なら何もしない', () => {
    const room = roomWithThreePlayers()

    expect(
      room.reorder(
        hostDevice,
        room.state.players.map((player) => player.playerId),
      ),
    ).toEqual([])
  })

  it('全プレイヤーを1回ずつ並べたものでなければ拒否する', () => {
    const room = roomWithThreePlayers()
    const [taro, hanako] = room.state.players.map((player) => player.playerId)
    const stranger = PlayerId.of('0000000e-0000-4000-8000-0000000000ff')

    expectDomainError(() => room.reorder(hostDevice, [taro!, hanako!]), 'INVALID_VALUE')
    expectDomainError(() => room.reorder(hostDevice, [taro!, hanako!, taro!]), 'INVALID_VALUE')
    expectDomainError(() => room.reorder(hostDevice, [taro!, hanako!, stranger]), 'INVALID_VALUE')
  })

  it('ホストだけ（R-10）', () => {
    const room = roomWithThreePlayers()
    const order = room.state.players.map((player) => player.playerId).reverse()

    expectDomainError(() => room.reorder(guestA, order), 'FORBIDDEN')
  })

  it('ゲーム中もできる。今の手番とラウンドは変えず、次から新しい順で進む（R-28）', () => {
    const room = roomWithThreePlayers()
    const [taro, hanako, jiro] = room.state.players.map((player) => player.playerId)
    room.startGame(hostDevice)
    const before = room.state.turn

    room.reorder(hostDevice, [taro!, jiro!, hanako!])
    expect(room.state.turn).toEqual(before)

    room.skipTurn(hostDevice)
    expect(room.state.turn).toMatchObject({ currentPlayerId: jiro, round: 1 })
    room.skipTurn(hostDevice)
    expect(room.state.turn).toMatchObject({ currentPlayerId: hanako, round: 1 })
    room.skipTurn(hostDevice)
    expect(room.state.turn).toMatchObject({ currentPlayerId: taro, round: 2 })
  })

  it('手番が移った後に並び替えても、手番は直前のプレイヤーに戻せる（R-18, R-28）', () => {
    const room = roomWithThreePlayers()
    const [taro, hanako, jiro] = room.state.players.map((player) => player.playerId)
    room.startGame(hostDevice)
    room.skipTurn(hostDevice)

    room.reorder(hostDevice, [hanako!, jiro!, taro!])
    room.revertTurn(hostDevice)

    expect(room.state.turn).toMatchObject({ currentPlayerId: taro, round: 1 })
  })
})

describe('Room.changeDiceSettings', () => {
  const threeFree = { diceCount: DiceCount.of(3), turnRule: 'free' } as const

  it('ホストがゲーム開始前に変える', () => {
    const room = openRoom()

    expect(room.changeDiceSettings(hostDevice, threeFree).map((stamped) => stamped.event)).toEqual([
      { type: 'DiceSettingsChanged', diceSettings: threeFree },
    ])
    expect(room.state.diceSettings).toEqual(threeFree)
    expect(room.changeDiceSettings(hostDevice, { ...threeFree })).toEqual([])
  })

  it('ホストだけ（R-10）', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))

    expectDomainError(() => room.changeDiceSettings(guestA, threeFree), 'FORBIDDEN')
  })

  it('ゲーム中は変えられない。ソロだけは変えられる（R-25）', () => {
    expectDomainError(
      () => playing(openRoom()).changeDiceSettings(hostDevice, threeFree),
      'GAME_IN_PROGRESS',
    )
    expect(openRoom({ solo: true }).changeDiceSettings(hostDevice, threeFree)).toHaveLength(1)
  })
})

describe('Room.changeHistoryVisibility', () => {
  it('ホストがゲーム開始前に変える', () => {
    const room = openRoom()

    expect(
      room.changeHistoryVisibility(hostDevice, 'always').map((stamped) => stamped.event),
    ).toEqual([{ type: 'HistoryVisibilityChanged', historyVisibility: 'always' }])
    expect(room.changeHistoryVisibility(hostDevice, 'always')).toEqual([])
  })

  it('ホストだけ（R-10）。ゲーム中は変えられない（R-25）', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))

    expectDomainError(() => room.changeHistoryVisibility(guestA, 'always'), 'FORBIDDEN')
    expectDomainError(
      () => playing(room).changeHistoryVisibility(hostDevice, 'always'),
      'GAME_IN_PROGRESS',
    )
  })

  it('ソロでは「ゲーム終了後」を選べない（R-27）', () => {
    expectDomainError(
      () => openRoom({ solo: true }).changeHistoryVisibility(hostDevice, 'afterGame'),
      'FORBIDDEN',
    )
  })
})

describe('Room.changeOutcomeMethod（UC-14）', () => {
  it('ホストがゲーム開始前に変え、種類だけを知らせる。同じ種類なら知らせない', () => {
    const room = openRoom()
    expect(room.state.outcomeMethodKind).toBe('uniform')

    expect(room.changeOutcomeMethod(hostDevice, 'bag').map((stamped) => stamped.event)).toEqual([
      { type: 'OutcomeMethodChanged', methodKind: 'bag' },
    ])
    expect(room.state.outcomeMethodKind).toBe('bag')
    expect(room.changeOutcomeMethod(hostDevice, 'bag')).toEqual([])
  })

  it('ホストだけ（R-10）。ゲーム中は変えられない（R-25）。ソロはいつでも変えられる', () => {
    const room = openRoom()
    room.join(guestA, name('はなこ'))

    expectDomainError(() => room.changeOutcomeMethod(guestA, 'bag'), 'FORBIDDEN')
    expectDomainError(
      () => playing(room).changeOutcomeMethod(hostDevice, 'bag'),
      'GAME_IN_PROGRESS',
    )
    expect(openRoom({ solo: true }).changeOutcomeMethod(hostDevice, 'bag')).toHaveLength(1)
  })
})

describe('isHistoryHidden（R-27）', () => {
  it('「ゲーム終了後」なら、ゲーム中だけ隠す。ゲームを終えたら見せる', () => {
    const room = openRoom()
    expect(room.state.historyVisibility).toBe('afterGame')
    expect(isHistoryHidden(room.state)).toBe(false)

    room.startGame(hostDevice)
    expect(isHistoryHidden(room.state)).toBe(true)

    room.endGame(hostDevice)
    expect(isHistoryHidden(room.state)).toBe(false)
  })

  it('「いつでも」なら、ゲーム中も隠さない。ソロは隠さない', () => {
    const room = openRoom()
    room.changeHistoryVisibility(hostDevice, 'always')
    expect(isHistoryHidden(playing(room).state)).toBe(false)
    expect(isHistoryHidden(openRoom({ solo: true }).state)).toBe(false)
  })
})

describe('複製への当てはめ', () => {
  it('返したイベントを開いた直後の状態に順に当てはめると、ホストの状態と一致する', () => {
    const room = openRoom({ hostName: 'たろう' })
    const initial = room.state
    const events: StampedRoomEvent[] = []

    events.push(...room.join(guestA, name('はなこ')))
    events.push(...room.join(guestB, name('じろう')))
    events.push(...room.addPlayer(guestA))
    events.push(...room.addPlayer(hostDevice))
    events.push(...room.rename(guestA, primaryOf(room, guestA).playerId, name('はな')))
    events.push(...room.changePresence(guestB, 'offline'))
    events.push(...room.join(guestB, name('じろう')))
    events.push(
      ...room.reorder(hostDevice, room.state.players.map((player) => player.playerId).reverse()),
    )
    events.push(...room.removePlayer(hostDevice, room.state.players[0]!.playerId))
    events.push(
      ...room.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(4), turnRule: 'free' }),
    )
    events.push(...room.changeHistoryVisibility(hostDevice, 'always'))
    events.push(...room.leave(guestB))
    events.push(...room.kick(hostDevice, guestA))

    const replica = events.reduce((state, stamped) => {
      expect(stamped.version).toBe(state.version + 1)

      return applyRoomEvent(state, stamped.event)
    }, initial)

    expect(replica).toEqual(room.state)
    expect(replica.version).toBe(events.length)
  })
})
