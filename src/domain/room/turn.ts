import type { DeviceId } from '../shared/DeviceId'
import type { PlayerId } from '../shared/PlayerId'
import type { Player, TurnRule, TurnState } from './RoomState'

/** プレイヤーの手番を、まだ振っていない状態で始める。 */
export function freshTurn(currentPlayerId: PlayerId, round: number): TurnState {
  return { currentPlayerId, round, lastRollId: null, pendingRoll: null, previous: null }
}

/** 手番順の先頭のプレイヤーから、ラウンド1で始める手番（R-16, R-23）。プレイヤーがいなければ `null`。 */
export function firstTurn(players: readonly Player[]): TurnState | null {
  const first = players[0]

  return first === undefined ? null : freshTurn(first.playerId, 1)
}

/** 進行ルールを切り替えた後の手番（ゲーム中だけ。R-16）。フリーなら手番をなくす。 */
export function turnForRule(
  turn: TurnState | null,
  players: readonly Player[],
  turnRule: TurnRule,
): TurnState | null {
  return turnRule === 'free' ? null : (turn ?? firstTurn(players))
}

/**
 * 手番順で次のプレイヤーと、その時点のラウンド。手番順の最後から先頭に戻ったらラウンドを1増やす。
 *
 * @param leavingDeviceId これから抜ける端末。その端末のプレイヤーは飛ばす（R-6）
 */
export function nextPlayer(
  players: readonly Player[],
  turn: TurnState,
  leavingDeviceId?: DeviceId,
): { readonly playerId: PlayerId; readonly round: number } {
  const index = players.findIndex((player) => player.playerId === turn.currentPlayerId)
  for (let step = 1; step <= players.length; step++) {
    const candidate = players[(index + step) % players.length]!
    if (candidate.deviceId !== leavingDeviceId) {
      const wrapped = index + step >= players.length

      return { playerId: candidate.playerId, round: wrapped ? turn.round + 1 : turn.round }
    }
  }

  throw new Error('次の手番のプレイヤーがいない')
}
