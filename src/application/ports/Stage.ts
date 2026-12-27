import type { DieFace } from '../../domain/shared/DieFace'
import type { RenderQuality } from './Storage'
import type { DecodedTrajectory } from './Trajectory'

/** 演出の再生の依頼。 */
export type StagePlayRequest = {
  /** デコードした軌跡（09 の I-2, I-4。再生の入力はこれと出目だけ）。 */
  readonly trajectory: DecodedTrajectory
  /**
   * 見せる出目（ダイスの順）。描画の側が、軌跡の自然な出目からこの出目に見えるよう、
   * 各ダイスの姿勢に面の回転を足す（P-1）。合計の表示も、回転を足した後の上面から求める。
   */
  readonly faces: readonly DieFace[]
  /** 中断すると、最後の姿勢まで飛ばして終える（次のロールが届いた・見直しを打ち切ったとき）。 */
  readonly signal?: AbortSignal
  /**
   * 描いた姿勢で上を向いている面の合計が変わったら呼ぶ（合計カード。09 の5章の3）。
   * 最初に描いたときは必ず呼ぶ。描いていないとき（キャンバスがない・描画のライブラリを読み込む前）は呼ばない。
   */
  readonly onTopSum?: (sum: number) => void
}

/**
 * 演出を描く場所（画面の側から使う）。画面のキャンバスを渡し、大きさとカメラの操作を伝える。
 * 描画のライブラリの読み込みや WebGL の準備は、実装の側の都合で遅れてもよい（渡したものは覚えておく）。
 */
export interface StageSurface {
  /** 描画先のキャンバスをつなぐ（画面に出たとき）。 */
  attach(canvas: HTMLCanvasElement): void
  /** キャンバスを外す（画面から消えたとき）。 */
  detach(): void
  /** 表示の大きさ（CSS ピクセル）。 */
  resize(width: number, height: number): void
  /** ドラッグの量（CSS ピクセル）だけカメラを回す。 */
  orbit(deltaX: number, deltaY: number): void
  /**
   * 演出していないときに置いておくダイス。`faces` は見せる出目（決まっていなければ `null`）。
   * すでにその出目で止まっていれば動かさない。違えば（開き直した・見直しを終えたなど）、その出目で並べ直す。
   */
  showDice(diceCount: number, faces: readonly DieFace[] | null): void
  /**
   * 描画の品質を変える（Q-42）。演出の途中でも、次の描画から変わる。
   * ただしアンチエイリアスは、キャンバスをつなぎ直したときに変わる（WebGL の制約）。画面はキャンバスを作り直す。
   */
  setQuality(quality: RenderQuality): void
}

/** 演出の効果音の ON/OFF（端末設定の `soundEnabled`。UC-20）。画面の側から切り替える。 */
export interface StageSound {
  setEnabled(enabled: boolean): void
}

/**
 * 演出の再生（07 の `StagePlayer`）。3D のダイス・合計カード・衝突音。
 * ホストもゲストも同じ入力で再生する（09 の I-2）。物理エンジンを参照しない（I-4）。
 */
export interface StagePlayer {
  /** 軌跡を再生し、最後の姿勢になったら解決する。中断されたら、最後の姿勢にして解決する。 */
  play(request: StagePlayRequest): Promise<void>
}
