import type { RoomState } from '../domain/room/RoomState'
import type { DeviceId } from '../domain/shared/DeviceId'
import type { PlayerId } from '../domain/shared/PlayerId'

/**
 * この端末が今、誰として振れるか（04 の 3.1）。UI のボタンの有効・無効を決めるのに使う。
 * 判定するのはホストで、ここは参考にすぎない（ゲストの複製は判定をしない。02）。
 * 準備中かどうか（T-9）とロール中かどうか（R-26）は、ここでは見ない。
 *
 * - `player`: そのプレイヤーとして振れる
 * - `choose`: フリーで端末に2人以上いるので、誰として振るかを選ぶ必要がある（UC-30）
 * - `none`: 振れない（ゲーム開始前・手番でない・この手番にもう振った）
 */
export type RollTarget =
  | { readonly kind: 'player'; readonly playerId: PlayerId }
  | { readonly kind: 'choose'; readonly candidates: readonly PlayerId[] }
  | { readonly kind: 'none'; readonly reason: 'notStarted' | 'notYourTurn' | 'alreadyRolled' }

/**
 * @param selected フリーで、利用者が選んだプレイヤー（端末の画面だけの状態）
 */
export function rollTargetOf(
  room: RoomState,
  deviceId: DeviceId,
  selected: PlayerId | null,
): RollTarget {
  if (room.phase !== 'playing') {
    return { kind: 'none', reason: 'notStarted' }
  }

  const own = room.players.filter((player) => player.deviceId === deviceId)
  const { turn } = room
  if (turn !== null) {
    // 順番制: 手番プレイヤーが自分の端末のプレイヤーなら、そのプレイヤーとして振る（選ばない）
    if (!own.some((player) => player.playerId === turn.currentPlayerId)) {
      return { kind: 'none', reason: 'notYourTurn' }
    }
    if (turn.lastRollId !== null && turn.pendingRoll === null) {
      return { kind: 'none', reason: 'alreadyRolled' }
    }

    return { kind: 'player', playerId: turn.currentPlayerId }
  }

  // フリー: 1人ならその人、2人以上なら選んだ人
  const [only] = own
  if (own.length === 1 && only !== undefined) {
    return { kind: 'player', playerId: only.playerId }
  }
  if (selected !== null && own.some((player) => player.playerId === selected)) {
    return { kind: 'player', playerId: selected }
  }

  return { kind: 'choose', candidates: own.map((player) => player.playerId) }
}
