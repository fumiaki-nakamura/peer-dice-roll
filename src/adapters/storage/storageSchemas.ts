import * as v from 'valibot'
import type { Invitation } from '../../application/invitation'
import type {
  DevicePreferences,
  SavedGuestSession,
  SavedRoom,
  SavedSolo,
} from '../../application/ports/Storage'
import {
  deviceIdSchema,
  diceCountSchema,
  historyStateSchema,
  hostSessionIdSchema,
  roomStateSchema,
} from '../../application/protocol/domainSchemas'
import { RollHistory } from '../../domain/history/RollHistory'
import { OutcomeGenerator, type OutcomeSnapshot } from '../../domain/outcome/OutcomeGenerator'
import {
  BagMethod,
  HybridMethod,
  type OutcomeMethod,
  UniformMethod,
} from '../../domain/outcome/OutcomeMethod'

/*
 * 保存したものを読むときのスキーマ。外に出すスキーマには、出力が保存の型に合うことを注記で確かめる。
 * 中身の整合（履歴の連鎖ハッシュ・出目生成器を作り直せるか）まで確かめ、通らなければ保存がないものとして扱う。
 */

const shortString = v.pipe(v.string(), v.maxLength(256))

export const preferencesSchema: v.GenericSchema<unknown, DevicePreferences> = v.object({
  deviceId: deviceIdSchema,
  playerName: shortString,
  soundEnabled: v.boolean(),
  locale: v.nullable(v.picklist(['ja', 'en'])),
  renderQuality: v.nullable(v.picklist(['high', 'standard', 'low'])),
})

const invitationSchema: v.GenericSchema<unknown, Invitation> = v.object({
  hostPeerId: v.pipe(shortString, v.minLength(1)),
  inviteToken: v.pipe(shortString, v.minLength(1)),
})

/** バッグの設定は、生成関数で作り直して確かめる（範囲外なら通さない）。 */
const outcomeMethodSchema: v.GenericSchema<unknown, OutcomeMethod> = v.variant('kind', [
  v.pipe(
    v.object({ kind: v.literal('uniform') }),
    v.transform(() => UniformMethod.create()),
  ),
  v.pipe(
    v.object({
      kind: v.literal('bag'),
      setCount: v.number(),
      refillThreshold: v.number(),
      refillSetCount: v.number(),
    }),
    v.check((method) => succeeds(() => BagMethod.create(method)), '不正なバッグの設定'),
    v.transform((method) => BagMethod.create(method)),
  ),
  v.pipe(
    v.object({
      kind: v.literal('hybrid'),
      bagPercent: v.number(),
      setCount: v.number(),
      refillThreshold: v.number(),
      refillSetCount: v.number(),
    }),
    v.check((method) => succeeds(() => HybridMethod.create(method)), '不正なハイブリッドの設定'),
    v.transform((method) => HybridMethod.create(method)),
  ),
])

const outcomeSnapshotSchema: v.GenericSchema<unknown, OutcomeSnapshot> = v.pipe(
  v.object({
    method: outcomeMethodSchema,
    bag: v.nullable(
      v.object({
        diceCount: diceCountSchema,
        remaining: v.array(v.pipe(v.number(), v.integer(), v.minValue(0))),
      }),
    ),
  }),
  v.check(
    (snapshot) => succeeds(() => OutcomeGenerator.restore(snapshot)),
    '作り直せない出目生成器',
  ),
)

const consistentHistorySchema = v.pipe(
  historyStateSchema,
  v.check((history) => RollHistory.isConsistent(history), '連鎖ハッシュの合わない履歴'),
)

export const savedRoomSchema: v.GenericSchema<unknown, SavedRoom> = v.pipe(
  v.object({
    room: roomStateSchema,
    history: consistentHistorySchema,
    outcome: outcomeSnapshotSchema,
    invitation: invitationSchema,
  }),
  v.check((saved) => saved.room.roomId === saved.history.roomId, '別のルームの履歴'),
)

export const savedSoloSchema: v.GenericSchema<unknown, SavedSolo> = v.pipe(
  v.object({
    room: roomStateSchema,
    history: consistentHistorySchema,
    outcome: outcomeSnapshotSchema,
  }),
  v.check((saved) => saved.room.solo, 'ソロではないルーム'),
  v.check((saved) => saved.room.roomId === saved.history.roomId, '別のルームの履歴'),
)

export const savedGuestSessionSchema: v.GenericSchema<unknown, SavedGuestSession> = v.pipe(
  v.object({
    invitation: invitationSchema,
    room: roomStateSchema,
    history: consistentHistorySchema,
    hostSessionId: hostSessionIdSchema,
    ready: v.boolean(),
  }),
  v.check((saved) => saved.room.roomId === saved.history.roomId, '別のルームの履歴'),
)

function succeeds(run: () => unknown): boolean {
  try {
    run()

    return true
  } catch {
    return false
  }
}
