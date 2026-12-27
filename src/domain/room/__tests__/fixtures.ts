import { DeviceId } from '../../shared/DeviceId'
import { PlayerId } from '../../shared/PlayerId'
import { PlayerName } from '../../shared/PlayerName'
import { RollId } from '../../shared/RollId'
import { RoomId } from '../../shared/RoomId'
import { Room } from '../Room'
import type { RoomState } from '../RoomState'

/** 種類（8桁の16進）と番号から、テスト用の UUID v4 を作る。 */
function uuid(kind: string, n: number): string {
  return `${kind}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
}

export const hostDevice = DeviceId.of(uuid('0000000d', 0))

/** ゲスト端末の端末 ID。 */
export function guest(n: number): DeviceId {
  return DeviceId.of(uuid('0000000d', n))
}

export const name = PlayerName.of

/** ロール ID を1から順に作る関数。 */
export function rollIdGenerator(): () => RollId {
  let n = 0

  return () => RollId.of(uuid('0000000c', ++n))
}

/** プレイヤー ID を1から順に作る関数。 */
export function playerIdGenerator(start = 0): () => PlayerId {
  let n = start

  return () => PlayerId.of(uuid('0000000e', ++n))
}

export function openRoom(params: { solo?: boolean; hostName?: string } = {}): Room {
  return Room.open({
    roomId: RoomId.of(uuid('0000000f', 1)),
    hostDeviceId: hostDevice,
    hostName: name(params.hostName ?? 'ホスト'),
    solo: params.solo ?? false,
    generatePlayerId: playerIdGenerator(),
  })
}

/** 状態の一部を書き換えて作り直す（ゲーム中など、まだ操作では作れない状態のテスト用）。 */
export function restoreWith(room: Room, patch: Partial<RoomState>): Room {
  return Room.restore({ ...room.state, ...patch }, playerIdGenerator(1000))
}

/** その端末のプレイヤーの名前（手番順）。 */
export function namesOf(room: Room, deviceId: DeviceId): string[] {
  return room.state.players
    .filter((player) => player.deviceId === deviceId)
    .map((player) => player.name)
}

/** その端末の主プレイヤー。 */
export function primaryOf(room: Room, deviceId: DeviceId) {
  const player = room.state.players.find((p) => p.deviceId === deviceId && p.isPrimary)
  if (player === undefined) {
    throw new Error(`主プレイヤーがいない: ${deviceId}`)
  }

  return player
}
