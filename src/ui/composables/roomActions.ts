import type { AppMode } from '../../app/AppContext'
import { TransportError } from '../../application/ports/Transport'
import type { CommandReply } from '../../application/protocol/messages'
import type { OutcomeMethod } from '../../domain/outcome/OutcomeMethod'
import type { DiceSettings, HistoryVisibility } from '../../domain/room/RoomState'
import type { DeviceId } from '../../domain/shared/DeviceId'
import { DomainError } from '../../domain/shared/DomainError'
import type { PlayerId } from '../../domain/shared/PlayerId'

/**
 * 操作の結果。拒否されたら、そのコード（拒否理由のコード、ドメインの例外のコード、`connectFailed`）。
 * 画面はコードから各言語の文言を出す。
 */
export type ActionResult = { readonly ok: true } | { readonly ok: false; readonly code: string }

/**
 * 画面からの操作。ソロとホストは端末内で実行し、ゲストはコマンドとしてホストに送る（07 の 2）。
 * 管理者の操作はホスト（とソロ）だけ。ゲストで呼ぶと `FORBIDDEN` になる。
 */
export type RoomActions = {
  roll(playerId: PlayerId): Promise<ActionResult>
  endTurn(playerId: PlayerId): Promise<ActionResult>
  addPlayer(): Promise<ActionResult>
  removePlayer(playerId: PlayerId): Promise<ActionResult>
  rename(playerId: PlayerId, name: string): Promise<ActionResult>
  /** ゲストの退出（UC-12）。 */
  leave(): Promise<ActionResult>
  startGame(): Promise<ActionResult>
  endGame(): Promise<ActionResult>
  skipTurn(): Promise<ActionResult>
  requestReroll(): Promise<ActionResult>
  grantExtraRoll(): Promise<ActionResult>
  revertTurn(): Promise<ActionResult>
  /** 手番順の並び替え（UC-18）。全プレイヤーを並べた順を渡す。 */
  reorder(playerIds: readonly PlayerId[]): Promise<ActionResult>
  kick(deviceId: DeviceId): Promise<ActionResult>
  changeDiceSettings(settings: DiceSettings): Promise<ActionResult>
  changeHistoryVisibility(visibility: HistoryVisibility): Promise<ActionResult>
  /** 出目方式（UC-14）。ホストとソロだけ。ゲストには種類だけが届く（Q-15）。 */
  changeOutcomeMethod(method: OutcomeMethod): Promise<ActionResult>
  resetHistory(): Promise<ActionResult>
}

/** そのモードでの操作を作る。 */
export function roomActions(mode: AppMode): RoomActions {
  if (mode.kind === 'guest') {
    const { client } = mode.session
    const forbidden = () => Promise.resolve<ActionResult>({ ok: false, code: 'FORBIDDEN' })

    return {
      roll: (playerId) => run(() => client.requestRoll(playerId)),
      endTurn: (playerId) => run(() => client.endTurn(playerId)),
      addPlayer: () => run(() => client.addPlayer()),
      removePlayer: (playerId) => run(() => client.removePlayer(playerId)),
      rename: (playerId, name) => run(() => client.rename(playerId, name)),
      leave: () => run(() => client.leave()),
      startGame: forbidden,
      endGame: forbidden,
      skipTurn: forbidden,
      requestReroll: forbidden,
      grantExtraRoll: forbidden,
      revertTurn: forbidden,
      reorder: forbidden,
      kick: forbidden,
      changeDiceSettings: forbidden,
      changeHistoryVisibility: forbidden,
      changeOutcomeMethod: forbidden,
      resetHistory: forbidden,
    }
  }

  const { session } = mode
  const { service } = session

  return {
    roll: (playerId) => run(() => service.roll(playerId)),
    endTurn: (playerId) => run(() => service.endTurn(playerId)),
    addPlayer: () => run(() => service.addPlayer()),
    removePlayer: (playerId) => run(() => service.removePlayer(playerId)),
    rename: (playerId, name) => run(() => service.rename(playerId, name)),
    leave: () => Promise.resolve({ ok: false, code: 'FORBIDDEN' }),
    startGame: () => run(() => service.startGame()),
    endGame: () => run(() => service.endGame()),
    skipTurn: () => run(() => service.skipTurn()),
    requestReroll: () => run(() => service.requestReroll()),
    grantExtraRoll: () => run(() => service.grantExtraRoll()),
    revertTurn: () => run(() => service.revertTurn()),
    reorder: (playerIds) => run(() => service.reorder(playerIds)),
    kick: (deviceId) => run(() => service.kick(deviceId)),
    changeDiceSettings: (settings) => run(() => service.changeDiceSettings(settings)),
    changeHistoryVisibility: (visibility) => run(() => service.changeHistoryVisibility(visibility)),
    // 出目生成器はホストのセッションが持ち、変えたら保存する（ルームのイベントにならない変更もあるため）
    changeOutcomeMethod: (method) => run(() => session.changeOutcomeMethod(method)),
    resetHistory: () => run(() => service.resetHistory()),
  }
}

/** 操作を実行し、拒否や通信の失敗をコードにする。それ以外の例外（不具合）は投げ直す。 */
export async function run(action: () => void | Promise<CommandReply>): Promise<ActionResult> {
  try {
    const reply = await action()
    if (reply !== undefined && !reply.ok) {
      return { ok: false, code: reply.reason }
    }

    return { ok: true }
  } catch (error) {
    if (error instanceof DomainError) {
      return { ok: false, code: error.code }
    }
    if (error instanceof TransportError) {
      return {
        ok: false,
        code:
          error.code === 'rejected' && error.rejectCode !== null
            ? error.rejectCode
            : 'connectFailed',
      }
    }
    throw error
  }
}
