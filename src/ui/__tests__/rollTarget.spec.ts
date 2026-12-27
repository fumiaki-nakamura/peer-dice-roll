import { describe, expect, it } from 'vitest'
import { rollDraft } from '../../domain/history/__tests__/fixtures'
import { RollHistory } from '../../domain/history/RollHistory'
import { guest, hostDevice, name, openRoom, primaryOf } from '../../domain/room/__tests__/fixtures'
import type { Room } from '../../domain/room/Room'
import { DiceCount } from '../../domain/shared/DiceCount'
import { rollTargetOf } from '../rollTarget'

const guestA = guest(0xa)

/** ホスト（たろう）とはなこ（複製あり）のルーム。 */
function room(params: { free?: boolean; start?: boolean } = {}): Room {
  const r = openRoom({ hostName: 'たろう' })
  r.join(guestA, name('はなこ'))
  r.addPlayer(guestA)
  if (params.free === true) {
    r.changeDiceSettings(hostDevice, { diceCount: DiceCount.of(2), turnRule: 'free' })
  }
  if (params.start !== false) {
    r.startGame(hostDevice)
  }

  return r
}

describe('rollTargetOf（04 の 3.1）', () => {
  it('ゲーム開始前は振れない', () => {
    expect(rollTargetOf(room({ start: false }).state, hostDevice, null)).toEqual({
      kind: 'none',
      reason: 'notStarted',
    })
  })

  describe('順番制', () => {
    it('手番プレイヤーが自分の端末のプレイヤーなら、そのプレイヤーとして振る', () => {
      const r = room()

      expect(rollTargetOf(r.state, hostDevice, null)).toEqual({
        kind: 'player',
        playerId: primaryOf(r, hostDevice).playerId,
      })
      expect(rollTargetOf(r.state, guestA, null)).toEqual({ kind: 'none', reason: 'notYourTurn' })
    })

    it('複製したプレイヤーの手番なら、その端末から振る', () => {
      const r = room()
      r.skipTurn(hostDevice)
      r.skipTurn(hostDevice)

      expect(rollTargetOf(r.state, guestA, null)).toEqual({
        kind: 'player',
        playerId: r.state.players.at(-1)!.playerId,
      })
    })

    it('振った後は、振り直しか追加ロールを指示されるまで振れない', () => {
      const r = room()
      const taro = primaryOf(r, hostDevice).playerId
      const permit = r.assertCanRoll(hostDevice, taro)
      r.markRolled(
        hostDevice,
        RollHistory.createRecord(
          RollHistory.empty(r.state.roomId),
          rollDraft({ playerId: taro, ...permit }),
        ),
      )

      expect(rollTargetOf(r.state, hostDevice, null)).toEqual({
        kind: 'none',
        reason: 'alreadyRolled',
      })
      r.grantExtraRoll(hostDevice)
      expect(rollTargetOf(r.state, hostDevice, null)).toEqual({ kind: 'player', playerId: taro })
    })
  })

  describe('フリー', () => {
    it('端末のプレイヤーが1人なら、その人として振る', () => {
      const r = room({ free: true })

      expect(rollTargetOf(r.state, hostDevice, null)).toEqual({
        kind: 'player',
        playerId: primaryOf(r, hostDevice).playerId,
      })
    })

    it('2人以上なら選ぶ。選んだ人として振る。ほかの端末のプレイヤーは選べない', () => {
      const r = room({ free: true })
      const hanako = primaryOf(r, guestA).playerId
      const hanako2 = r.state.players.at(-1)!.playerId

      expect(rollTargetOf(r.state, guestA, null)).toEqual({
        kind: 'choose',
        candidates: [hanako, hanako2],
      })
      expect(rollTargetOf(r.state, guestA, hanako2)).toEqual({ kind: 'player', playerId: hanako2 })
      expect(rollTargetOf(r.state, guestA, primaryOf(r, hostDevice).playerId).kind).toBe('choose')
    })
  })
})
