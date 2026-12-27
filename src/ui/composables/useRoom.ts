import { type ShallowRef, onScopeDispose, shallowRef, watch } from 'vue'
import type { AppContext, AppMode } from '../../app/AppContext'
import type { ConnectionQuality } from '../../application/connectionQuality'
import type { GuestStatus } from '../../application/guest/GuestRoomClient'
import type { PlaybackState } from '../../application/playback/RollPlayback'
import type { EventMessage } from '../../application/protocol/messages'
import type { HistoryState } from '../../domain/history/RollHistory'
import type { RollRecord } from '../../domain/history/RollRecord'
import type { RoomState } from '../../domain/room/RoomState'
import type { RollId } from '../../domain/shared/RollId'

/**
 * 画面に出すルームの状態。モード（ソロ・ホスト・ゲスト）に関係なく同じ形にする。
 * 素のデータを `shallowRef` で持つ（深い走査をしない。軌跡のバイナリは入れない。09 の A-3）。
 */
export type RoomView = {
  readonly room: RoomState | null
  readonly history: HistoryState | null
  /** 振れるか（準備中でないか。T-9）。 */
  readonly ready: boolean
  /** 最後に振られたロールの記録（今の演出と合計を出すのに使う）。 */
  readonly lastRoll: RollRecord | null
  /** この端末のロールの演出の状態（04 の3章）。待機に戻るまで、次のロールは押せない。 */
  readonly playback: PlaybackState
  /** ゲストとしての状態（ゲストのときだけ）。 */
  readonly guestStatus: GuestStatus | null
  /**
   * 接続の品質（UC-22）。ゲストはホストとの接続、ホストはゲストとの接続のうちいちばん悪いもの。
   * 測っていない（ソロ・まだ測っていない・つないでいるゲストがいない）なら `null`。
   */
  readonly linkQuality: ConnectionQuality | null
  /** 見直せる記録（軌跡保存庫に保存してあるもの。09 の A-4）。 */
  readonly reviewable: ReadonlySet<RollId>
}

/** 端末のモードを、Vue の状態にする。 */
export function useMode(context: AppContext): ShallowRef<AppMode> {
  const mode = shallowRef(context.mode)
  onScopeDispose(
    context.subscribe((next) => {
      mode.value = next
    }),
  )

  return mode
}

/** ルームの状態・履歴・準備中かどうかを、Vue の状態にする。モードが変わったら付け替える。 */
export function useRoomView(mode: ShallowRef<AppMode>): ShallowRef<RoomView> {
  const view = shallowRef<RoomView>(viewOf(mode.value))

  watch(
    mode,
    (current, _previous, onCleanup) => {
      view.value = viewOf(current)
      onCleanup(
        follow(current, (patch) => {
          view.value = { ...view.value, ...patch }
        }),
      )
    },
    { immediate: true },
  )

  return view
}

function viewOf(mode: AppMode): RoomView {
  if (mode.kind === 'guest') {
    const { client } = mode.session
    const { replica } = client

    return {
      room: replica.room,
      history: replica.history,
      ready: replica.ready,
      lastRoll: replica.history?.records.at(-1) ?? null,
      playback: mode.session.playback.state,
      guestStatus: client.status,
      linkQuality: client.linkQuality,
      reviewable: new Set(mode.session.playback.reviewableIds),
    }
  }
  const { service } = mode.session

  return {
    room: service.roomState,
    history: service.historyState,
    ready: service.isReady,
    lastRoll: service.historyState.records.at(-1) ?? null,
    playback: mode.session.playback.state,
    guestStatus: null,
    linkQuality: service.linkQuality,
    reviewable: new Set(mode.session.playback.reviewableIds),
  }
}

/** モードの部品の変化を追い、変わったところを知らせる。戻り値を呼ぶとやめる。 */
function follow(mode: AppMode, update: (patch: Partial<RoomView>) => void): () => void {
  const stopPlayback = mode.session.playback.subscribe({
    state: (playback) => update({ playback }),
    // 保存庫の側の Set は変わり続けるので、写しを渡す（画面が変化に気付けるように）
    reviewable: (rollIds) => update({ reviewable: new Set(rollIds) }),
  })
  const stopRoom = followRoom(mode, update)

  return () => {
    stopPlayback()
    stopRoom()
  }
}

function followRoom(mode: AppMode, update: (patch: Partial<RoomView>) => void): () => void {
  if (mode.kind === 'guest') {
    const { client } = mode.session
    const replicaState = () => ({ room: client.replica.room, history: client.replica.history })

    return client.subscribe({
      status: (guestStatus) => update({ guestStatus }),
      snapshot: (replica) =>
        update({
          ...replicaState(),
          ready: replica.ready,
          lastRoll: replica.history?.records.at(-1) ?? null,
        }),
      events: (messages) => update({ ...replicaState(), ...lastRollOf(messages) }),
      readiness: (ready) => update({ ready }),
      quality: (linkQuality) => update({ linkQuality }),
    })
  }

  const { service } = mode.session

  return service.subscribe({
    events: (messages) =>
      update({ room: service.roomState, history: service.historyState, ...lastRollOf(messages) }),
    readiness: (ready) => update({ ready }),
    quality: (linkQuality) => update({ linkQuality }),
  })
}

/** イベントの中の最後のロール。なければ何も変えない。 */
function lastRollOf(messages: readonly EventMessage[]): Partial<RoomView> {
  for (let i = messages.length - 1; i >= 0; i--) {
    const { event } = messages[i]!
    if (event.type === 'DiceRolled') {
      return { lastRoll: event.record }
    }
  }

  return {}
}
