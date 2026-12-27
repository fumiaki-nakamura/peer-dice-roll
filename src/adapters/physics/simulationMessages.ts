import type { SimulatedTrajectory } from '../../domain/trajectory/TrajectoryPool'

/*
 * メインスレッドと、物理シミュレーションの Web Worker の間のメッセージ。
 * メインスレッドの側が cannon-es を読み込まないように、Worker のディレクトリの外に置く（09 の I-1）。
 */

/** 事前選別で捨てた理由。 */
export type RejectionReason =
  /** 上限の時間のうちに静止しなかった。 */
  | 'timeout'
  /** ダイスがトレイの外に出た（すり抜けなど）。 */
  | 'outOfTray'
  /** 傾いたまま止まり、出目がはっきりしない（壁やほかのダイスに立てかかったなど）。 */
  | 'tilted'
  /** 静止までが短すぎる。 */
  | 'tooShort'

/** メインスレッド → Worker。 */
export type SimulationRequest = {
  /** 応答と対応させる番号。 */
  readonly id: number
  readonly seed: number
  readonly diceCount: number
}

/** Worker → メインスレッド。 */
export type SimulationResponse =
  | {
      readonly id: number
      readonly kind: 'accepted'
      /** エンコード済みの軌跡（Transferable で渡す）。 */
      readonly payload: ArrayBuffer
      readonly trajectory: SimulatedTrajectory
      /** シミュレーションの刻みの数（調査用）。 */
      readonly steps: number
      /** シミュレーションとエンコードにかかった時間（調査用）。 */
      readonly elapsedMs: number
    }
  | {
      readonly id: number
      readonly kind: 'rejected'
      readonly reason: RejectionReason
      readonly steps: number
      readonly elapsedMs: number
    }
  | {
      readonly id: number
      /** シミュレーションかエンコードで例外が起きた。 */
      readonly kind: 'failed'
      readonly message: string
    }
