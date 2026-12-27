import type { RollRecord } from '../../domain/history/RollRecord'
import { DiceOutcome } from '../../domain/shared/DiceOutcome'
import type { RollId } from '../../domain/shared/RollId'
import type { TrajectoryRef } from '../../domain/shared/TrajectoryRef'
import type { StagePlayer } from '../ports/Stage'
import type { EventMessage } from '../protocol/messages'
import type {
  DecodedTrajectory,
  TrajectoryArchive,
  TrajectoryCache,
  TrajectoryDecoder,
} from '../ports/Trajectory'

/**
 * 端末のロールの見え方（04 の3章）のうち、`DiceRolled` を受け取ってから待機に戻るまで。
 * 「要求中」は画面の操作の側が持つ。
 */
export type PlaybackState =
  | { readonly kind: 'idle' }
  /** 軌跡が届くのを待っている（準備中の仕組みがあるので、通常は起きない。保険）。 */
  | { readonly kind: 'receiving'; readonly record: RollRecord }
  /**
   * 転がり中（軌跡を再生している）。`topSum` は、描いている姿勢で上を向いている面の合計（合計カード）。
   * まだ描いていなければ `null`。
   */
  | { readonly kind: 'animating'; readonly record: RollRecord; readonly topSum: number | null }
  /**
   * 結果を確定表示している。`animated` は軌跡を再生できたか。
   * できなかったとき（届かない・壊れている）は、出目の組だけを表示する。結果は `DiceRolled` の時点で確定している。
   */
  | { readonly kind: 'settled'; readonly record: RollRecord; readonly animated: boolean }
  /**
   * 過去のロールを見直している（UC-37）。自分の端末だけの再生で、手番やロール中の判定（R-26）には関わらない。
   * 再生し終えたら `finished` になり、最後の姿勢と記録の合計を出したまま、見直しを終える（履歴を閉じる）まで待つ。
   */
  | {
      readonly kind: 'reviewing'
      readonly record: RollRecord
      readonly topSum: number | null
      readonly finished: boolean
    }

export type PlaybackListener = {
  readonly state?: (state: PlaybackState) => void
  /** 見直せる記録が変わった。 */
  readonly reviewable?: (rollIds: ReadonlySet<RollId>) => void
}

const IDLE: PlaybackState = Object.freeze({ kind: 'idle' })

/**
 * ロールの演出の再生（07 の `RollPlayback`。09 の5章・6章）。ホストもゲストも同じこのクラスで再生する（I-2）。
 *
 * 1. `DiceRolled` の軌跡を軌跡キャッシュから探す。なければ一定時間待ち、届かなければ出目だけを表示する
 * 2. デコードして、見せる出目と一緒に `StagePlayer` に渡す（ホストは片道の遅延の分だけ待ってから。Q-39）
 * 3. 再生が終わったら、軌跡を軌跡保存庫に移し、軌跡キャッシュから消す（A-1）
 * 4. 確定表示の時間が過ぎたら、待機に戻る
 *
 * 演出の途中で次の `DiceRolled` が届いたら（通常は起きない）、今の演出を最後の姿勢まで飛ばして確定表示し、
 * 確定表示の時間を待たずに次の演出を始める（04 の3章）。
 *
 * 軌跡のバイナリやデコードした配列は、状態にもリスナーにも渡さない（A-3。Vue のリアクティブな状態に入れないため）。
 */
export class RollPlayback {
  /** 軌跡が届くのを待つ時間（仮の値）。 */
  static readonly DEFAULT_RECEIVE_TIMEOUT_MS = 5_000

  private readonly cache: TrajectoryCache
  private readonly decoder: TrajectoryDecoder
  private readonly stage: StagePlayer
  private readonly archive: TrajectoryArchive
  private readonly startDelayMs: number
  private readonly settleMs: number
  private readonly receiveTimeoutMs: number
  private readonly diagnostic: (message: string) => void

  private currentState: PlaybackState = IDLE
  private readonly listeners = new Set<PlaybackListener>()
  /** いちばん新しい再生（本番のロールか、見直し）。 */
  private current: {
    readonly kind: 'roll' | 'review'
    readonly controller: AbortController
    readonly done: Promise<void>
  } | null = null
  /** 軌跡の受信を待っている再生。 */
  private waiting: { readonly ref: TrajectoryRef; readonly deliver: () => void } | null = null
  private readonly reviewable = new Set<RollId>()
  /** 保存庫への操作を1つずつ順に行う（ゲームの開始で消した後に、前のゲームの保存が残らないように）。 */
  private archiveQueue: Promise<void> = Promise.resolve()
  /** 保存庫を消すたびに増やす。消す前に始めた保存は、見直せる記録に加えない。 */
  private archiveGeneration = 0
  private disposed = false

  constructor(params: {
    cache: TrajectoryCache
    decoder: TrajectoryDecoder
    stage: StagePlayer
    archive: TrajectoryArchive
    /** 再生を始める前に待つ時間。ホストだけが片道の遅延の分を指定する（Q-39）。ゲストとソロは0。 */
    startDelayMs: number
    /** 確定表示の時間（ロール中の長さ R-26 の `settleMs` と同じ値にする）。 */
    settleMs: number
    receiveTimeoutMs?: number
    diagnostic?: (message: string) => void
  }) {
    this.cache = params.cache
    this.decoder = params.decoder
    this.stage = params.stage
    this.archive = params.archive
    this.startDelayMs = params.startDelayMs
    this.settleMs = params.settleMs
    this.receiveTimeoutMs = params.receiveTimeoutMs ?? RollPlayback.DEFAULT_RECEIVE_TIMEOUT_MS
    this.diagnostic = params.diagnostic ?? (() => {})
  }

  get state(): PlaybackState {
    return this.currentState
  }

  /** 見直せる記録（軌跡保存庫に保存済みのもの。A-4）。 */
  get reviewableIds(): ReadonlySet<RollId> {
    return this.reviewable
  }

  /** 変化を知らせる。戻り値を呼ぶとやめる。 */
  subscribe(listener: PlaybackListener): () => void {
    this.listeners.add(listener)

    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 軌跡保存庫に残っている記録を、見直せる記録として読み込む（リロードした後）。 */
  restore(): Promise<void> {
    const generation = this.archiveGeneration

    return this.enqueueArchive(async () => {
      const rollIds = await this.archive.list()
      if (generation !== this.archiveGeneration) {
        return
      }
      for (const rollId of rollIds) {
        this.reviewable.add(rollId)
      }
      this.notifyReviewable()
    })
  }

  /**
   * ルームのイベントを当てはめる。`DiceRolled` を再生し、ゲームの開始・履歴のリセットで保存庫を空にする（09 の6）。
   * 取りこぼしの回復で複数のロールがまとめて届いたら、前のものは最後まで飛ばし、最後のものを再生する。
   */
  apply(messages: readonly EventMessage[]): void {
    for (const { event } of messages) {
      switch (event.type) {
        case 'DiceRolled':
          this.rolled(event.record)
          break
        case 'GameStarted':
        case 'HistoryReset':
          this.clearArchive()
          break
        default:
          break
      }
    }
  }

  /** `DiceRolled` を受け取った（自分のロールも、ほかの端末のロールも）。 */
  rolled(record: RollRecord): void {
    if (this.disposed) {
      return
    }

    const previous = this.current
    previous?.controller.abort()
    const controller = new AbortController()
    const done = (async () => {
      // 待つものがなければ、すぐに状態を変える（待機のままだと、演出の前に結果が見えてしまう）
      if (previous !== null) {
        await previous.done
      }
      try {
        await this.play(record, controller.signal)
      } catch (error) {
        // 結果は確定しているので、演出に何が起きても出目は表示し、振れない状態のまま止まらないようにする
        this.diagnostic(`ロールの再生で予期しない失敗: ${String(error)}`)
        this.setState({ kind: 'settled', record, animated: false })
        if (!controller.signal.aborted && !this.disposed) {
          this.setState(IDLE)
        }
      }
    })()
    this.current = { kind: 'roll', controller, done }
    void done.finally(() => {
      if (this.current?.done === done) {
        this.current = null
      }
    })
  }

  /**
   * 過去のロールを見直す（UC-37。09 の6）。自分の端末だけで、保存した軌跡を記録の出目で再生する。
   *
   * - 本番の再生（受信待ち・転がり中・確定表示）の間は始めない。見直せない記録（保存していない）も始めない
   * - 見直している途中に別の記録を見直すと、前の見直しを打ち切る。本番のロールが届いたら打ち切る（`rolled`）
   * - 読み込んだ軌跡はこの見直しの間だけ持ち、終わったら手放す（A-2。メモリに溜めない）
   *
   * 見直しが終わる（再生し終える・打ち切られる）と解決する。始められなければ `false`。
   */
  async startReview(record: RollRecord): Promise<boolean> {
    const busy = this.current?.kind === 'roll' || !['idle', 'reviewing'].includes(this.state.kind)
    if (this.disposed || busy || !this.reviewable.has(record.rollId)) {
      return false
    }

    const previous = this.current
    previous?.controller.abort()
    const controller = new AbortController()
    let reviewed = false
    const done = (async () => {
      await previous?.done
      reviewed = await this.review(record, controller.signal)
    })()
    this.current = { kind: 'review', controller, done }
    void done.finally(() => {
      if (this.current?.done === done) {
        this.current = null
      }
    })
    await done

    return reviewed
  }

  /** 見直しを終えて、待機に戻る（再生の途中なら打ち切る）。 */
  endReview(): void {
    if (this.current?.kind === 'review') {
      this.current.controller.abort()
    }
    if (this.state.kind === 'reviewing') {
      this.setState(IDLE)
    }
  }

  /** 軌跡が軌跡キャッシュに入った（ゲストが受信した）。待っていた軌跡なら再生を始める。 */
  trajectoryArrived(ref: TrajectoryRef): void {
    if (
      this.waiting !== null &&
      this.waiting.ref.hostSessionId === ref.hostSessionId &&
      this.waiting.ref.trajectoryId === ref.trajectoryId
    ) {
      this.waiting.deliver()
    }
  }

  /** 軌跡保存庫を空にする（ゲームの開始・履歴のリセット。09 の6）。 */
  clearArchive(): void {
    this.archiveGeneration++
    this.reviewable.clear()
    this.notifyReviewable()
    void this.enqueueArchive(() => this.archive.clear())
  }

  /** 再生をやめる（モードを切り替えたとき）。演出は最後の姿勢まで飛ばす。 */
  dispose(): void {
    this.disposed = true
    this.current?.controller.abort()
    this.listeners.clear()
  }

  private async play(record: RollRecord, signal: AbortSignal): Promise<void> {
    const ref = record.trajectory
    let payload = this.cache.get(ref)
    if (payload === null) {
      this.setState({ kind: 'receiving', record })
      payload = await this.waitForTrajectory(ref, signal)
    }

    const trajectory = payload === null ? null : this.decode(payload, record)
    let animated = false
    if (trajectory !== null) {
      // 再生を始めるまでの間も、結果は見せない
      this.setState({ kind: 'animating', record, topSum: null })
      await delay(this.startDelayMs, signal)
      const onTopSum = (topSum: number) => {
        // 中断した後（最後の姿勢まで飛ばしたとき）の合計は、続く確定表示で出す
        if (!signal.aborted) {
          this.setState({ kind: 'animating', record, topSum })
        }
      }
      try {
        await this.stage.play({ trajectory, faces: record.outcome.faces, signal, onTopSum })
        animated = true
      } catch (error) {
        this.diagnostic(`演出の再生に失敗した（出目だけを表示する）: ${String(error)}`)
      }
    }
    if (payload !== null) {
      if (trajectory !== null) {
        this.save(record.rollId, payload)
      }
      // 保存庫に移したら、キャッシュの参照は手放す（A-1）
      this.cache.delete(ref)
    }

    this.setState({ kind: 'settled', record, animated })
    await delay(this.settleMs, signal)
    if (!signal.aborted && !this.disposed) {
      this.setState(IDLE)
    }
  }

  /** 保存庫から読み込んで再生する。読めなければ `false`（待機のまま）。 */
  private async review(record: RollRecord, signal: AbortSignal): Promise<boolean> {
    let payload: ArrayBuffer | null
    try {
      payload = await this.archive.load(record.rollId)
    } catch (error) {
      payload = null
      this.diagnostic(`見直す軌跡を読み込めなかった: ${String(error)}`)
    }
    const trajectory = payload === null || signal.aborted ? null : this.decode(payload, record)
    if (trajectory === null || signal.aborted) {
      return false
    }

    this.setState({ kind: 'reviewing', record, topSum: null, finished: false })
    try {
      await this.stage.play({
        trajectory,
        faces: record.outcome.faces,
        signal,
        onTopSum: (topSum) => {
          if (!signal.aborted) {
            this.setState({ kind: 'reviewing', record, topSum, finished: false })
          }
        },
      })
    } catch (error) {
      this.diagnostic(`見直しの再生に失敗した: ${String(error)}`)
    }
    if (!signal.aborted) {
      const topSum = DiceOutcome.sum(record.outcome)
      this.setState({ kind: 'reviewing', record, topSum, finished: true })
    }

    return true
  }

  /** 軌跡が届くまで待つ。届かない・中断されたら `null`。 */
  private waitForTrajectory(ref: TrajectoryRef, signal: AbortSignal): Promise<ArrayBuffer | null> {
    if (signal.aborted) {
      return Promise.resolve(null)
    }

    return new Promise((resolve) => {
      const finish = (payload: ArrayBuffer | null) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        this.waiting = null
        resolve(payload)
      }
      const onAbort = () => finish(null)
      const timer = setTimeout(() => {
        this.diagnostic(`軌跡 ${ref.trajectoryId} が届かなかったので、出目だけを表示する`)
        finish(null)
      }, this.receiveTimeoutMs)
      signal.addEventListener('abort', onAbort, { once: true })
      this.waiting = { ref, deliver: () => finish(this.cache.get(ref)) }
    })
  }

  /** デコードし、記録と合っているかを確かめる。合わなければ `null`（出目だけを表示する）。 */
  private decode(payload: ArrayBuffer, record: RollRecord): DecodedTrajectory | null {
    const trajectory = this.decoder.decode(payload)
    if (trajectory === null) {
      this.diagnostic(`軌跡 ${record.trajectory.trajectoryId} をデコードできなかった`)
      return null
    }
    const { header } = trajectory
    if (
      header.hostSessionId !== record.trajectory.hostSessionId ||
      header.trajectoryId !== record.trajectory.trajectoryId ||
      header.diceCount !== record.outcome.faces.length
    ) {
      this.diagnostic(`軌跡 ${record.trajectory.trajectoryId} が記録と合わない`)
      return null
    }

    return trajectory
  }

  private save(rollId: RollId, payload: ArrayBuffer): void {
    const generation = this.archiveGeneration
    void this.enqueueArchive(async () => {
      const saved = await this.archive.save(rollId, payload)
      if (!saved) {
        this.diagnostic('軌跡を保存できなかった（この記録は見直せない）')
        return
      }
      if (generation === this.archiveGeneration) {
        this.reviewable.add(rollId)
        this.notifyReviewable()
      }
    })
  }

  /** 保存庫への操作を順に行う。失敗しても、後の操作は続ける。 */
  private enqueueArchive(operation: () => Promise<unknown>): Promise<void> {
    const next = this.archiveQueue.then(operation).then(
      () => undefined,
      (error: unknown) => this.diagnostic(`軌跡保存庫の操作に失敗した: ${String(error)}`),
    )
    this.archiveQueue = next

    return next
  }

  private setState(state: PlaybackState): void {
    this.currentState = state
    for (const listener of this.listeners) {
      listener.state?.(state)
    }
  }

  private notifyReviewable(): void {
    for (const listener of this.listeners) {
      listener.reviewable?.(this.reviewable)
    }
  }
}

/** `ms` だけ待つ。中断されたら、すぐに終える。 */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) {
    return Promise.resolve()
  }

  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
  })
}
