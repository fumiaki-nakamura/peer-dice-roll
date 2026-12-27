import type { HistoryState } from '../../domain/history/RollHistory'
import type { OutcomeSnapshot } from '../../domain/outcome/OutcomeGenerator'
import type { RoomState } from '../../domain/room/RoomState'
import type { DeviceId } from '../../domain/shared/DeviceId'
import type { HostSessionId } from '../../domain/shared/HostSessionId'
import type { Invitation } from '../invitation'

/*
 * 端末に保存するもののポート（07 の主なポート）。実装は localStorage（接頭辞付き。07 の 4.2）。
 * 読めない・壊れている・形式が古い保存は「保存がない」として扱う（`load` が `null` を返す）。
 * 書けなかったとき（容量超過・プライベートブラウズなど）も例外は投げない。
 */

/** 表示の言語（07 の 4.6）。MVP は日本語と英語。 */
export type Locale = 'ja' | 'en'

/** 描画の品質（09 の描画の品質の設定）。 */
export type RenderQuality = 'high' | 'standard' | 'low'

/** その端末だけの設定（01 の `DevicePreferences`）。ほかの端末には送らない。 */
export type DevicePreferences = {
  /** 端末を識別する永続的な ID。初回起動時に作る。 */
  readonly deviceId: DeviceId
  /** 主プレイヤーの名前（利用者が入れたまま）。まだ入れていなければ空。使うときに `PlayerName.of` で確かめる。 */
  readonly playerName: string
  readonly soundEnabled: boolean
  /** 利用者が選んだ言語。選んでいなければ `null`（ブラウザの言語に従う）。 */
  readonly locale: Locale | null
  /** 利用者が選んだ描画の品質。選んでいなければ `null`（性能の手がかりから起動のたびに推定する）。 */
  readonly renderQuality: RenderQuality | null
}

export interface PreferencesStore {
  /** 端末設定を読む。まだなければ、新しい端末 ID と既定値で作って保存してから返す。 */
  load(): DevicePreferences
  save(preferences: DevicePreferences): void
}

/** ホストがリロードに備えて保存するもの（06 の 4）。軌跡プールは保存しない（Q-36）。 */
export type SavedRoom = {
  readonly room: RoomState
  readonly history: HistoryState
  /** 出目生成器（バッグの中身を含む）。ゲストには送らない。 */
  readonly outcome: OutcomeSnapshot
  /** 配った招待をそのまま使えるように、ホストの Peer ID と招待トークンも残す。 */
  readonly invitation: Invitation
}

export interface RoomStore {
  load(): SavedRoom | null
  save(saved: SavedRoom): void
  /** ルームを閉じたとき。 */
  clear(): void
}

/**
 * ソロが保存するもの（リロードしても続けるため。2026-11-07 の決定）。配る相手がいないので、招待は持たない。
 * ホストの保存とは別に持つ（ルームを開いて閉じた後に、ソロの続きに戻れるように）。
 */
export type SavedSolo = {
  readonly room: RoomState
  readonly history: HistoryState
  readonly outcome: OutcomeSnapshot
}

export interface SoloStore {
  load(): SavedSolo | null
  save(saved: SavedSolo): void
}

/** ゲストがリロードに備えて保存するもの（04 の 1.2）。軌跡キャッシュは保存しない。 */
export type SavedGuestSession = {
  /** 招待（URL の招待パラメータは読み込んだ後に消すため）。 */
  readonly invitation: Invitation
  readonly room: RoomState
  readonly history: HistoryState
  readonly hostSessionId: HostSessionId
  readonly ready: boolean
}

export interface GuestSessionStore {
  load(): SavedGuestSession | null
  save(session: SavedGuestSession): void
  /** 退出・強制退室・ルームの終了・再接続の拒否のとき（04 の 1.2）。 */
  clear(): void
}
