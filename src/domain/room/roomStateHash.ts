import { StateHash } from '../shared/StateHash'
import type { RoomState, TurnState } from './RoomState'

/**
 * ルームの状態の正規化した表現（07 の 1.1）。
 *
 * オブジェクトのキーの並び順（作り方や通信の経路で変わりうる）に左右されないよう、値を決まった順の配列にする。
 * 浮動小数点は含まない。出目生成器と軌跡プールはホストだけが持つので含めない。
 * 表現を変えたら、ホストとゲストで版をそろえる必要がある。
 */
export function canonicalRoomState(state: RoomState): string {
  // RoomState に項目を足したら、ここが型エラーになる（ハッシュへの入れ忘れを防ぐ）
  const fields: Record<keyof RoomState, unknown> = {
    version: state.version,
    roomId: state.roomId,
    solo: state.solo,
    hostDeviceId: state.hostDeviceId,
    phase: state.phase,
    devices: state.devices.map((device) => [device.deviceId, device.presence]),
    players: state.players.map((player) => [
      player.playerId,
      player.deviceId,
      player.name,
      player.isPrimary,
    ]),
    turn: canonicalTurn(state.turn),
    diceSettings: [state.diceSettings.diceCount, state.diceSettings.turnRule],
    historyVisibility: state.historyVisibility,
    outcomeMethodKind: state.outcomeMethodKind,
  }

  return JSON.stringify([
    fields.version,
    fields.roomId,
    fields.solo,
    fields.hostDeviceId,
    fields.phase,
    fields.devices,
    fields.players,
    fields.turn,
    fields.diceSettings,
    fields.historyVisibility,
    fields.outcomeMethodKind,
  ])
}

function canonicalTurn(turn: TurnState | null): unknown {
  if (turn === null) {
    return null
  }

  const { previous } = turn

  return [
    turn.currentPlayerId,
    turn.round,
    turn.lastRollId,
    turn.pendingRoll,
    previous === null ? null : [previous.playerId, previous.round, previous.lastRollId],
  ]
}

/**
 * ゲーム進行状況のハッシュ（`stateHash`）。イベントと ping に付け、ゲストの複製がホストとずれていないかを確かめる。
 * 毎回全体から計算する（ルームの状態は小さいので十分に速い）。
 */
export function roomStateHash(state: RoomState): StateHash {
  return StateHash.ofText(canonicalRoomState(state))
}
