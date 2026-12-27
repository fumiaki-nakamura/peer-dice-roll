import * as v from 'valibot'
import type { HistoryState } from '../../domain/history/RollHistory'
import type { RollRecord } from '../../domain/history/RollRecord'
import type { RoomEvent, StampedRoomEvent } from '../../domain/room/RoomEvent'
import type { RoomState } from '../../domain/room/RoomState'
import { DeviceId } from '../../domain/shared/DeviceId'
import { DiceCount } from '../../domain/shared/DiceCount'
import { DiceOutcome } from '../../domain/shared/DiceOutcome'
import { DieFace } from '../../domain/shared/DieFace'
import { FormatVersion } from '../../domain/shared/FormatVersion'
import { HostSessionId } from '../../domain/shared/HostSessionId'
import { PlayerId } from '../../domain/shared/PlayerId'
import { PlayerName } from '../../domain/shared/PlayerName'
import { RollId } from '../../domain/shared/RollId'
import { RoomId } from '../../domain/shared/RoomId'
import { StateHash } from '../../domain/shared/StateHash'
import { TrajectoryId } from '../../domain/shared/TrajectoryId'

/*
 * 通信で受け取ったドメインの値・状態・イベントを確かめるスキーマ（07 の2章「受け取った側でスキーマ検証してから使う」）。
 *
 * 値オブジェクトは、生成関数（`DeviceId.of` など）がそのままの値を返すものだけを受け付ける（正規化が必要な値は拒否する）。
 * 送る側も同じ生成関数で作った値を送るので、正しい相手なら必ず通る。
 * 外に出すスキーマには `v.GenericSchema<unknown, ドメインの型>` を注記して、出力がドメインの型に合うことを型で確かめる。
 */

/** 値オブジェクトの生成関数を、そのまま通る値だけを受け付けるスキーマにする。 */
function valueObject<T>(of: (value: never) => T, name: string): v.GenericSchema<unknown, T> {
  return v.custom<T>((input) => {
    try {
      return Object.is(of(input as never), input)
    } catch {
      return false
    }
  }, `不正な${name}`)
}

const integerAtLeast = (min: number) => v.pipe(v.number(), v.integer(), v.minValue(min))

export const deviceIdSchema = valueObject(DeviceId.of, '端末 ID')
export const playerIdSchema = valueObject(PlayerId.of, 'プレイヤー ID')
export const roomIdSchema = valueObject(RoomId.of, 'ルーム ID')
export const rollIdSchema = valueObject(RollId.of, 'ロール ID')
export const playerNameSchema = valueObject(PlayerName.of, 'プレイヤー名')
export const diceCountSchema = valueObject(DiceCount.of, 'ダイス数')
export const dieFaceSchema = valueObject(DieFace.of, '出目')
export const stateHashSchema = valueObject(StateHash.of, 'ハッシュ')
export const hostSessionIdSchema = valueObject(HostSessionId.of, 'ホストセッション ID')
export const trajectoryIdSchema = valueObject(TrajectoryId.of, '軌跡 ID')
export const formatVersionSchema = valueObject(FormatVersion.of, 'データ形式の版')

/** 出目の組。受け取った後は、凍結した `DiceOutcome` にする。 */
const diceOutcomeSchema = v.pipe(
  v.object({ faces: v.array(dieFaceSchema) }),
  v.check(
    (outcome) => outcome.faces.length >= DiceCount.MIN && outcome.faces.length <= DiceCount.MAX,
    '不正な出目の数',
  ),
  v.transform((outcome) => DiceOutcome.of(outcome.faces)),
)

export const rollRecordSchema: v.GenericSchema<unknown, RollRecord> = v.object({
  rollId: rollIdSchema,
  sequenceNo: integerAtLeast(1),
  rolledAt: integerAtLeast(0),
  playerId: playerIdSchema,
  playerName: playerNameSchema,
  rolledBy: playerIdSchema,
  rolledByName: playerNameSchema,
  round: v.nullable(integerAtLeast(1)),
  replaces: v.nullable(rollIdSchema),
  outcome: diceOutcomeSchema,
  methodKind: v.picklist(['uniform', 'bag', 'hybrid']),
  trajectory: v.object({ hostSessionId: hostSessionIdSchema, trajectoryId: trajectoryIdSchema }),
  chainHash: stateHashSchema,
})

const presenceSchema = v.picklist(['online', 'offline'])

const playerSchema = v.object({
  playerId: playerIdSchema,
  deviceId: deviceIdSchema,
  name: playerNameSchema,
  isPrimary: v.boolean(),
})

const diceSettingsSchema = v.object({
  diceCount: diceCountSchema,
  turnRule: v.picklist(['ordered', 'free']),
})

const historyVisibilitySchema = v.picklist(['always', 'afterGame'])
const outcomeMethodKindSchema = v.picklist(['uniform', 'bag', 'hybrid'])

const turnStateSchema = v.object({
  currentPlayerId: playerIdSchema,
  round: integerAtLeast(1),
  lastRollId: v.nullable(rollIdSchema),
  pendingRoll: v.nullable(v.picklist(['reroll', 'extraRoll'])),
  previous: v.nullable(
    v.object({
      playerId: playerIdSchema,
      round: integerAtLeast(1),
      lastRollId: v.nullable(rollIdSchema),
    }),
  ),
})

export const roomStateSchema: v.GenericSchema<unknown, RoomState> = v.object({
  roomId: roomIdSchema,
  solo: v.boolean(),
  hostDeviceId: deviceIdSchema,
  devices: v.array(v.object({ deviceId: deviceIdSchema, presence: presenceSchema })),
  players: v.array(playerSchema),
  phase: v.picklist(['lobby', 'playing']),
  turn: v.nullable(turnStateSchema),
  diceSettings: diceSettingsSchema,
  historyVisibility: historyVisibilitySchema,
  outcomeMethodKind: outcomeMethodKindSchema,
  version: integerAtLeast(0),
})

export const roomEventSchema: v.GenericSchema<unknown, RoomEvent> = v.variant('type', [
  v.object({ type: v.literal('DeviceJoined'), deviceId: deviceIdSchema, player: playerSchema }),
  v.object({ type: v.literal('DeviceRejoined'), deviceId: deviceIdSchema }),
  v.object({
    type: v.literal('DeviceLeft'),
    deviceId: deviceIdSchema,
    playerIds: v.array(playerIdSchema),
    reason: v.picklist(['left', 'kicked']),
  }),
  v.object({ type: v.literal('PlayerAdded'), player: playerSchema }),
  v.object({ type: v.literal('PlayerRemoved'), playerId: playerIdSchema }),
  v.object({ type: v.literal('PlayerRenamed'), playerId: playerIdSchema, name: playerNameSchema }),
  v.object({
    type: v.literal('PresenceChanged'),
    deviceId: deviceIdSchema,
    presence: presenceSchema,
  }),
  v.object({ type: v.literal('TurnOrderChanged'), playerIds: v.array(playerIdSchema) }),
  v.object({ type: v.literal('DiceSettingsChanged'), diceSettings: diceSettingsSchema }),
  v.object({
    type: v.literal('HistoryVisibilityChanged'),
    historyVisibility: historyVisibilitySchema,
  }),
  v.object({ type: v.literal('OutcomeMethodChanged'), methodKind: outcomeMethodKindSchema }),
  v.object({ type: v.literal('GameStarted'), firstPlayerId: v.nullable(playerIdSchema) }),
  v.object({ type: v.literal('GameEnded') }),
  v.object({
    type: v.literal('TurnPassed'),
    fromPlayerId: playerIdSchema,
    toPlayerId: playerIdSchema,
    reason: v.picklist(['ended', 'skipped', 'left']),
    round: integerAtLeast(1),
  }),
  v.object({ type: v.literal('RerollRequested'), playerId: playerIdSchema, rollId: rollIdSchema }),
  v.object({ type: v.literal('ExtraRollGranted'), playerId: playerIdSchema }),
  v.object({
    type: v.literal('TurnReverted'),
    fromPlayerId: playerIdSchema,
    turn: turnStateSchema,
  }),
  v.object({ type: v.literal('DiceRolled'), record: rollRecordSchema }),
  v.object({ type: v.literal('HistoryReset'), resetBy: playerIdSchema }),
])

export const stampedRoomEventSchema: v.GenericSchema<unknown, StampedRoomEvent> = v.object({
  version: integerAtLeast(1),
  event: roomEventSchema,
})

export const historyStateSchema: v.GenericSchema<unknown, HistoryState> = v.object({
  roomId: roomIdSchema,
  resetCount: integerAtLeast(0),
  records: v.array(rollRecordSchema),
  nextSequenceNo: integerAtLeast(1),
  baseHash: stateHashSchema,
})
