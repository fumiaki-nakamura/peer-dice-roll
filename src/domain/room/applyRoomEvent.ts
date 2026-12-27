import type { DeviceId } from '../shared/DeviceId'
import type { RollRecord } from '../history/RollRecord'
import type { RoomEvent } from './RoomEvent'
import type { Player, Presence, RoomState, TurnState } from './RoomState'
import { freshTurn, turnForRule } from './turn'

/**
 * イベントをルームの状態に当てはめ、`version` を1増やした新しい状態を返す（R-11）。
 *
 * ホストの `Room` もゲストの複製も、状態はこの関数だけで変える。当てはめ方が1つなので、
 * ホストと複製がずれない。規則の判定はしない（判定はホストの `Room` がイベントを作る前に済ませる）。
 */
export function applyRoomEvent(state: RoomState, event: RoomEvent): RoomState {
  return { ...evolve(state, event), version: state.version + 1 }
}

function evolve(state: RoomState, event: RoomEvent): RoomState {
  switch (event.type) {
    case 'DeviceJoined':
      return {
        ...state,
        devices: [...state.devices, { deviceId: event.deviceId, presence: 'online' }],
        players: [...state.players, event.player],
      }
    case 'DeviceRejoined':
      return withPresence(state, event.deviceId, 'online')
    case 'PresenceChanged':
      return withPresence(state, event.deviceId, event.presence)
    case 'DeviceLeft': {
      const { turn } = state
      // いなくなったプレイヤーには手番を戻せない
      const previousLeft =
        turn !== null && turn.previous !== null && event.playerIds.includes(turn.previous.playerId)

      return {
        ...state,
        devices: state.devices.filter((device) => device.deviceId !== event.deviceId),
        players: state.players.filter((player) => player.deviceId !== event.deviceId),
        turn: turn !== null && previousLeft ? { ...turn, previous: null } : turn,
      }
    }
    case 'PlayerAdded':
      return { ...state, players: [...state.players, event.player] }
    case 'PlayerRemoved':
      return {
        ...state,
        players: state.players.filter((player) => player.playerId !== event.playerId),
      }
    case 'PlayerRenamed':
      return {
        ...state,
        players: state.players.map((player) =>
          player.playerId === event.playerId ? { ...player, name: event.name } : player,
        ),
      }
    case 'TurnOrderChanged': {
      const byId = new Map(state.players.map((player) => [player.playerId, player]))

      return {
        ...state,
        players: event.playerIds
          .map((playerId) => byId.get(playerId))
          .filter((player): player is Player => player !== undefined),
      }
    }
    case 'DiceSettingsChanged':
      return {
        ...state,
        diceSettings: event.diceSettings,
        // ゲーム中に進行ルールを変えられるのはソロだけ（R-16, R-25）
        turn:
          state.phase === 'playing'
            ? turnForRule(state.turn, state.players, event.diceSettings.turnRule)
            : state.turn,
      }
    case 'HistoryVisibilityChanged':
      return { ...state, historyVisibility: event.historyVisibility }
    case 'OutcomeMethodChanged':
      return { ...state, outcomeMethodKind: event.methodKind }
    case 'GameStarted':
      return {
        ...state,
        phase: 'playing',
        turn: event.firstPlayerId === null ? null : freshTurn(event.firstPlayerId, 1),
      }
    case 'GameEnded':
      return { ...state, phase: 'lobby', turn: null }
    case 'TurnPassed':
      return { ...state, turn: passedTurn(state.turn, event) }
    case 'DiceRolled':
      return { ...state, turn: rolledTurn(state.turn, event.record) }
    case 'RerollRequested':
      return { ...state, turn: state.turn && { ...state.turn, pendingRoll: 'reroll' } }
    case 'ExtraRollGranted':
      return { ...state, turn: state.turn && { ...state.turn, pendingRoll: 'extraRoll' } }
    case 'TurnReverted':
      return { ...state, turn: event.turn }
    case 'HistoryReset':
      // 履歴だけが変わる（ルームは version だけ進む）
      return state
  }
}

/**
 * 手番が移った後の手番。終えた・スキップした手番は、戻せるように覚えておく（R-18）。
 * いなくなったプレイヤーの手番は戻せないので覚えない。
 */
function passedTurn(
  turn: TurnState | null,
  event: Extract<RoomEvent, { type: 'TurnPassed' }>,
): TurnState {
  const next = freshTurn(event.toPlayerId, event.round)
  if (turn === null || event.reason === 'left') {
    return next
  }

  return {
    ...next,
    previous: { playerId: turn.currentPlayerId, round: turn.round, lastRollId: turn.lastRollId },
  }
}

/**
 * 振った後の手番。順番制で手番プレイヤーが振ったら「ロール済み」にする（指示されたもう1回のロールは使い切る）。
 * 振ったら手番はもう戻せない（R-18）。フリーには手番がないので変えない。
 */
function rolledTurn(turn: TurnState | null, record: RollRecord): TurnState | null {
  if (turn === null || turn.currentPlayerId !== record.playerId) {
    return turn
  }

  return { ...turn, lastRollId: record.rollId, pendingRoll: null, previous: null }
}

function withPresence(state: RoomState, deviceId: DeviceId, presence: Presence): RoomState {
  return {
    ...state,
    devices: state.devices.map((device) =>
      device.deviceId === deviceId ? { ...device, presence } : device,
    ),
  }
}
