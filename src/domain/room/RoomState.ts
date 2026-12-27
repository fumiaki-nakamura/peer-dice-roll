import type { OutcomeMethod } from '../outcome/OutcomeMethod'
import type { DeviceId } from '../shared/DeviceId'
import type { DiceCount } from '../shared/DiceCount'
import type { PlayerId } from '../shared/PlayerId'
import type { PlayerName } from '../shared/PlayerName'
import type { RollId } from '../shared/RollId'
import type { RoomId } from '../shared/RoomId'

/** ゲームの段階。顔ぶれ（入退室・複製・手番順）を変えられるのはゲーム開始前だけ（R-20）。 */
export type RoomPhase = 'lobby' | 'playing'

/** 端末の接続状態。その端末のプレイヤー全員に当てはまる。 */
export type Presence = 'online' | 'offline'

/** 進行ルール。順番制（手番プレイヤーだけ振れる）か、フリー（誰でもいつでも振れる）か。 */
export type TurnRule = 'ordered' | 'free'

/** 履歴（一覧・統計・見直し）をいつでも見せるか、ゲームを終えるまでホストも含めて隠すか（R-27）。 */
export type HistoryVisibility = 'always' | 'afterGame'

/**
 * 出目方式の種類（全員に見せる。Q-15）。パラメータとバッグの中身は、ホストの出目生成器だけが持つ（03 の `OutcomeMethodChanged`）。
 */
export type OutcomeMethodKind = OutcomeMethod['kind']

export type DiceSettings = {
  readonly diceCount: DiceCount
  readonly turnRule: TurnRule
}

/** ルームにいる端末。操作の主体（actor）と在室状態の単位。 */
export type RoomDevice = {
  readonly deviceId: DeviceId
  readonly presence: Presence
}

/** ルームでダイスを振る人。1台の端末に複数人いてもよい。 */
export type Player = {
  readonly playerId: PlayerId
  readonly deviceId: DeviceId
  readonly name: PlayerName
  /** 端末がルームに入ったときに、端末設定の名前でできたプレイヤー。各端末にちょうど1人（R-12）。 */
  readonly isPrimary: boolean
}

/**
 * ホストが手番プレイヤーに指示した、もう1回のロール。
 * - `reroll`: 取り消して振り直す（間違えたとき。新しい記録が前の記録を置き換える。R-17）
 * - `extraRoll`: 追加で振る（ゲームのルール。前の記録も有効。R-19）
 */
export type PendingRoll = 'reroll' | 'extraRoll'

/** 手番を戻すために覚えておく、直前の手番の終える直前の状態（R-18）。 */
export type PreviousTurn = {
  readonly playerId: PlayerId
  readonly round: number
  readonly lastRollId: RollId | null
}

/**
 * 手番。ゲーム中・順番制のときだけある。
 *
 * 04 の手番の状態遷移とは次のように対応する。
 * - ロール待ち: `lastRollId` が `null`
 * - ロール済み: `lastRollId` があり、`pendingRoll` が `null`
 * - 振り直し待ち: `pendingRoll` が `reroll`（`lastRollId` は取り消す記録）
 * - 追加ロール可: `pendingRoll` が `extraRoll`
 */
export type TurnState = {
  readonly currentPlayerId: PlayerId
  /** 手番順が一周するたびに1増える。 */
  readonly round: number
  /** この手番の最後の有効なロール。 */
  readonly lastRollId: RollId | null
  readonly pendingRoll: PendingRoll | null
  /** 手番を戻せるときだけある（新しい手番プレイヤーがまだ振っていない間）。 */
  readonly previous: PreviousTurn | null
}

/**
 * ルームの状態。ホストが持ち、ゲストには複製を配る。
 *
 * 素のデータ（通信と保存にそのまま使える形）にしてある。
 * 変えるのは `applyRoomEvent` だけで、ホストもゲストの複製も同じ関数で当てはめる。
 */
export type RoomState = {
  readonly roomId: RoomId
  /** 通信せずに1台で遊んでいるか。ソロはゲーム開始前を飛ばし、設定をいつでも変えられる（R-24, R-25）。 */
  readonly solo: boolean
  readonly hostDeviceId: DeviceId
  /** 入室した順。先頭はホスト端末。 */
  readonly devices: readonly RoomDevice[]
  /** 並び順が手番順。 */
  readonly players: readonly Player[]
  readonly phase: RoomPhase
  /** ゲーム中・順番制なら必ずプレイヤーの誰か。それ以外は `null`（R-5）。 */
  readonly turn: TurnState | null
  readonly diceSettings: DiceSettings
  readonly historyVisibility: HistoryVisibility
  readonly outcomeMethodKind: OutcomeMethodKind
  /** 状態が変わるたびに1増える（R-11）。取りこぼしの検出に使う。 */
  readonly version: number
}

/**
 * 今、履歴（一覧・統計・見直し）を隠すか（R-27）。履歴の公開が「ゲーム終了後」で、ゲーム中なら、ホストを含む全端末で隠す。
 * いま振ったロールの演出と合計は隠さない。隠すのは表示だけで、記録は今までどおり全端末に配る。ソロでは選べない。
 */
export function isHistoryHidden(state: RoomState): boolean {
  return !state.solo && state.historyVisibility === 'afterGame' && state.phase === 'playing'
}
