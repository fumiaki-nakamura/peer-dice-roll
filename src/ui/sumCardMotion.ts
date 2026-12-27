import type { SumCardMotion } from './sumCardPacer'

/** 裏返しの前半（向こうへ倒す）と後半（こちらへ起こす）の速さの変化。旧実装と同じ。 */
const TURN_OUT_EASING = 'cubic-bezier(0, 0.5, 0.5, 1)'
const TURN_IN_EASING = 'cubic-bezier(0.5, 0, 1, 0.5)'
/** 確定したときに、揺れていた傾きを戻す時間。 */
const SETTLE_MS = 200
/** 確定したときの残像の時間。 */
const AFTERIMAGE_MS = 500

/** 合計カードの要素。 */
export type SumCardElements = {
  /** カード全体。転がり中は `rolling` を付ける（半透明で揺れる。CSS で書く）。 */
  readonly card: HTMLElement
  /** 数字。裏返すのはこの要素。 */
  readonly face: HTMLElement
  /** 確定したときに広がって消える残像。 */
  readonly afterimage: HTMLElement
}

/**
 * 合計カードの要素を、Web Animations API で動かす（旧実装の CSS transition を置き換えた）。
 * 動きを減らす設定（`prefers-reduced-motion`）のとき・アニメーションが使えないときは、数字を置き換えるだけにする。
 */
export class ElementSumCardMotion implements SumCardMotion {
  private readonly elements: SumCardElements
  private readonly animated: boolean
  /** 今の半回転。 */
  private turning: { readonly animation: Animation; readonly durationMs: number } | null = null
  private halfMs = 0

  constructor(elements: SumCardElements, options: { animated: boolean }) {
    this.elements = elements
    this.animated = options.animated && typeof elements.face.animate === 'function'
  }

  show(text: string, rolling: boolean): void {
    this.stopTurning()
    this.elements.face.textContent = text
    this.elements.card.classList.toggle('rolling', rolling)
  }

  async flip(text: string, halfMs: number): Promise<void> {
    this.halfMs = halfMs
    if (!this.animated) {
      this.elements.face.textContent = text
      return
    }
    if (!(await this.turn(0, 90, TURN_OUT_EASING))) {
      return
    }
    // 真横を向いて見えないときに、数字を置き換える
    this.elements.face.textContent = text
    if (await this.turn(-90, 0, TURN_IN_EASING)) {
      this.stopTurning()
    }
  }

  pace(halfMs: number): void {
    this.halfMs = halfMs
    const turning = this.turning
    turning?.animation.updatePlaybackRate(turning.durationMs / halfMs)
  }

  settle(text: string): void {
    const { card, face, afterimage } = this.elements
    this.stopTurning()
    face.textContent = text
    // 揺れていた傾きから、正面へ戻す
    const tilt = this.animated ? getComputedStyle(card).transform : ''
    card.classList.remove('rolling')
    if (!this.animated) {
      return
    }
    if (tilt !== '' && tilt !== 'none') {
      card.animate([{ transform: tilt }, { transform: 'none' }], {
        duration: SETTLE_MS,
        easing: TURN_IN_EASING,
      })
    }
    if (text !== '') {
      afterimage.textContent = text
      afterimage.animate(
        [
          { opacity: 0.5, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(1.5)', textShadow: '0 0 10px white' },
        ],
        { duration: AFTERIMAGE_MS, easing: TURN_OUT_EASING },
      )
    }
  }

  /** 部品を外すとき。動いているものを止める。 */
  dispose(): void {
    this.stopTurning()
  }

  /** `from` から `to` まで、縦の軸で回す。最後まで回ったら `true`、打ち切られたら `false`。 */
  private async turn(from: number, to: number, easing: string): Promise<boolean> {
    const durationMs = this.halfMs
    const animation = this.elements.face.animate(
      [{ transform: `rotateY(${from}deg)` }, { transform: `rotateY(${to}deg)` }],
      // 前半の終わりの姿勢（真横）を、後半を始めるまで保つ
      { duration: durationMs, easing, fill: 'forwards' },
    )
    const previous = this.turning
    this.turning = { animation, durationMs }
    previous?.animation.cancel()
    try {
      await animation.finished
    } catch {
      // cancel() で打ち切られた
      return false
    }

    return this.turning?.animation === animation
  }

  private stopTurning(): void {
    const turning = this.turning
    this.turning = null
    turning?.animation.cancel()
  }
}

/** 動きを減らす設定になっていないか。 */
export function prefersMotion(): boolean {
  return typeof window.matchMedia !== 'function'
    ? true
    : !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
