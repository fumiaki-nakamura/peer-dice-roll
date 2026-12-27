import { describe, expect, it } from 'vitest'
import { DiceCount } from '../../shared/DiceCount'
import { applyRoomEvent } from '../applyRoomEvent'
import type { StampedRoomEvent } from '../RoomEvent'
import type { RoomState } from '../RoomState'
import { canonicalRoomState, roomStateHash } from '../roomStateHash'
import { guest, hostDevice, name, openRoom, primaryOf, rollIdGenerator } from './fixtures'

const guestA = guest(0xa)

/** ゲーム中で、手番を戻せる状態（previous あり）のルーム。 */
function playingRoom() {
  const room = openRoom({ hostName: 'たろう' })
  room.join(guestA, name('はなこ'))
  room.startGame(hostDevice)
  room.skipTurn(hostDevice)

  return room
}

describe('roomStateHash', () => {
  it('16進の小文字16桁', () => {
    expect(roomStateHash(openRoom().state)).toMatch(/^[0-9a-f]{16}$/)
  })

  it('同じイベントを当てはめた複製は、ホストと同じハッシュになる', () => {
    const room = openRoom({ hostName: 'たろう' })
    const initial = room.state
    const events: StampedRoomEvent[] = [
      ...room.join(guestA, name('はなこ')),
      ...room.addPlayer(guestA),
      ...room.startGame(hostDevice),
      ...room.skipTurn(hostDevice),
    ]

    const replica = events.reduce((state, stamped) => applyRoomEvent(state, stamped.event), initial)

    expect(roomStateHash(replica)).toBe(roomStateHash(room.state))
  })

  it('オブジェクトのキーの並び順には左右されない', () => {
    const { state } = playingRoom()
    const turn = state.turn!
    const reordered: RoomState = {
      outcomeMethodKind: state.outcomeMethodKind,
      historyVisibility: state.historyVisibility,
      diceSettings: {
        turnRule: state.diceSettings.turnRule,
        diceCount: state.diceSettings.diceCount,
      },
      turn: {
        previous: turn.previous && {
          lastRollId: turn.previous.lastRollId,
          round: turn.previous.round,
          playerId: turn.previous.playerId,
        },
        pendingRoll: turn.pendingRoll,
        lastRollId: turn.lastRollId,
        round: turn.round,
        currentPlayerId: turn.currentPlayerId,
      },
      phase: state.phase,
      players: state.players.map((player) => ({
        isPrimary: player.isPrimary,
        name: player.name,
        deviceId: player.deviceId,
        playerId: player.playerId,
      })),
      devices: state.devices.map((device) => ({
        presence: device.presence,
        deviceId: device.deviceId,
      })),
      hostDeviceId: state.hostDeviceId,
      solo: state.solo,
      roomId: state.roomId,
      version: state.version,
    }

    expect(canonicalRoomState(reordered)).toBe(canonicalRoomState(state))
  })

  describe('どの項目が違ってもハッシュが変わる', () => {
    const base = playingRoom().state
    const turn = base.turn!
    const otherRollId = rollIdGenerator()()

    it.each<[string, Partial<RoomState>]>([
      ['version', { version: base.version + 1 }],
      ['ソロかどうか', { solo: true }],
      ['ゲームの段階', { phase: 'lobby' }],
      ['在室状態', { devices: base.devices.map((d) => ({ ...d, presence: 'offline' })) }],
      ['手番順', { players: [...base.players].reverse() }],
      ['プレイヤー名', { players: base.players.map((p) => ({ ...p, name: name('じろう') })) }],
      [
        '手番プレイヤー',
        { turn: { ...turn, currentPlayerId: primaryOf(playingRoom(), hostDevice).playerId } },
      ],
      ['ラウンド', { turn: { ...turn, round: turn.round + 1 } }],
      ['最後のロール', { turn: { ...turn, lastRollId: otherRollId } }],
      ['指示されたロール', { turn: { ...turn, pendingRoll: 'extraRoll' } }],
      ['直前の手番', { turn: { ...turn, previous: null } }],
      ['手番の有無', { turn: null }],
      ['ダイス数', { diceSettings: { ...base.diceSettings, diceCount: DiceCount.of(3) } }],
      ['進行ルール', { diceSettings: { ...base.diceSettings, turnRule: 'free' } }],
      ['履歴の公開', { historyVisibility: 'afterGame' }],
      ['出目方式の種類', { outcomeMethodKind: 'bag' }],
    ])('%s', (_, patch) => {
      expect(roomStateHash({ ...base, ...patch })).not.toBe(roomStateHash(base))
    })
  })
})
