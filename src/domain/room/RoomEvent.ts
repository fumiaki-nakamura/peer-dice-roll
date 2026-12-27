import type { DeviceId } from '../shared/DeviceId'
import type { PlayerId } from '../shared/PlayerId'
import type { PlayerName } from '../shared/PlayerName'
import type { RollId } from '../shared/RollId'
import type { HistoryEvent } from '../history/RollHistory'
import type {
  DiceSettings,
  HistoryVisibility,
  OutcomeMethodKind,
  Player,
  Presence,
  TurnState,
} from './RoomState'

/**
 * ホストで確定したルームの変更。全員に配り、ゲストはこれを当てはめて複製を更新する（03 のドメインイベント）。
 * 表示用の文言は入れない（各端末が自分の言語で文言にする。07 の 4.6）。
 */
export type RoomEvent =
  /** 新しい端末が入室し、主プレイヤーができた。 */
  | { readonly type: 'DeviceJoined'; readonly deviceId: DeviceId; readonly player: Player }
  /** オフラインだった端末が、同じ端末 ID で戻った。その端末のプレイヤー全員が戻る（R-2）。 */
  | { readonly type: 'DeviceRejoined'; readonly deviceId: DeviceId }
  /** 端末がルームから抜けた（自分から退出した、または強制退室された）。その端末のプレイヤー全員が抜ける。 */
  | {
      readonly type: 'DeviceLeft'
      readonly deviceId: DeviceId
      readonly playerIds: readonly PlayerId[]
      readonly reason: 'left' | 'kicked'
    }
  /** 端末がプレイヤーを複製した。手番順の最後に入る（R-15）。 */
  | { readonly type: 'PlayerAdded'; readonly player: Player }
  | { readonly type: 'PlayerRemoved'; readonly playerId: PlayerId }
  | { readonly type: 'PlayerRenamed'; readonly playerId: PlayerId; readonly name: PlayerName }
  | { readonly type: 'PresenceChanged'; readonly deviceId: DeviceId; readonly presence: Presence }
  /** 新しい手番順（全プレイヤーの ID を並べたもの）。 */
  | { readonly type: 'TurnOrderChanged'; readonly playerIds: readonly PlayerId[] }
  | { readonly type: 'DiceSettingsChanged'; readonly diceSettings: DiceSettings }
  | { readonly type: 'HistoryVisibilityChanged'; readonly historyVisibility: HistoryVisibility }
  /** 出目方式の種類が変わった（パラメータとバッグの中身は含めない。03 の `OutcomeMethodChanged`）。 */
  | { readonly type: 'OutcomeMethodChanged'; readonly methodKind: OutcomeMethodKind }
  /** ゲームを開始した。順番制なら手番順の先頭のプレイヤーから、ラウンド1で始める（R-23）。 */
  | { readonly type: 'GameStarted'; readonly firstPlayerId: PlayerId | null }
  /** ゲームを終えた。手番をなくし、ゲーム開始前に戻る（R-23）。 */
  | { readonly type: 'GameEnded' }
  /** 手番が移った。 */
  | {
      readonly type: 'TurnPassed'
      readonly fromPlayerId: PlayerId
      readonly toPlayerId: PlayerId
      /** 手番を終えた / ホストがスキップした / 手番プレイヤーがいなくなった（R-6）。 */
      readonly reason: 'ended' | 'skipped' | 'left'
      /** 移った後のラウンド。 */
      readonly round: number
    }
  /** ホストが手番プレイヤーの直前の結果を取り消し、振り直させる（R-17）。 */
  | { readonly type: 'RerollRequested'; readonly playerId: PlayerId; readonly rollId: RollId }
  /** ホストが手番プレイヤーに、追加でもう1回振らせる（R-19）。 */
  | { readonly type: 'ExtraRollGranted'; readonly playerId: PlayerId }
  /** ホストが手番を直前のプレイヤーに戻した（R-18）。`turn` は戻した後の手番。 */
  | { readonly type: 'TurnReverted'; readonly fromPlayerId: PlayerId; readonly turn: TurnState }
  /**
   * ロール履歴を変えるイベント（`DiceRolled`・`HistoryReset`）。ルームの `version` を共有する。
   * ルームは `DiceRolled` で手番を「ロール済み」にする。
   */
  | HistoryEvent

/** 当てはめた後の `version` を付けたイベント。封筒（07 の `event`）にはこの形で載せる。 */
export type StampedRoomEvent = {
  readonly version: number
  readonly event: RoomEvent
}
