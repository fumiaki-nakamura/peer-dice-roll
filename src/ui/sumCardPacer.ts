/** 合計カードの見た目を動かす側（画面の部品が実装する）。 */
export interface SumCardMotion {
  /**
   * アニメーションなしで数字を置く。`rolling` なら転がり中の見た目（半透明で揺れる）、そうでなければ確定した見た目。
   * 裏返している途中なら打ち切る。
   */
  show(text: string, rolling: boolean): void
  /** 数字を裏返して置き換える（半回転ずつ `halfMs`）。終わったら解決する。`show` で打ち切られたときも解決する。 */
  flip(text: string, halfMs: number): Promise<void>
  /** 裏返している途中なら、残りを半回転 `halfMs` の速さにする。 */
  pace(halfMs: number): void
  /** 数字を置き、確定した見た目にする（不透明にして、残像を出す）。 */
  settle(text: string): void
}

/**
 * 合計カードの動き（01 の用語集の `SumCard`。旧実装の `NumberCard` から移植）。画面の要素には触れない。
 *
 * - 転がっている間に合計が変わるたび、カードを裏返して新しい数字にする
 * - 変わる回数が多いほど速く裏返す（直近1秒に変わった回数で、半回転を 500ms〜24ms にする）
 * - 裏返している間に変わったら、速さだけを変える。裏返し終えたら、いちばん新しい数字にもう一度裏返す
 * - 確定したら、裏返し終えてから確定した見た目にする
 */
export class SumCardPacer {
  /** 半回転のいちばん長い時間（1秒に1回だけ変わったとき）。 */
  static readonly MAX_HALF_MS = 500
  /** 半回転のいちばん短い時間。 */
  static readonly MIN_HALF_MS = 24
  /** 変わった回数を数える時間。 */
  static readonly WINDOW_MS = 1000

  private readonly motion: SumCardMotion
  private readonly now: () => number
  private text = ''
  private rolling = false
  /** 直近に変わった時刻。 */
  private changedAt: number[] = []
  /** 転がり始めてから変わった回数（裏返している間に変わったかを見る）。 */
  private changeCount = 0
  private flipping = false
  private settlePending = false
  /** 転がり始めるたび・置き直すたびに増やす。前の裏返しの続きを止めるため。 */
  private generation = 0

  constructor(motion: SumCardMotion, now: () => number = () => performance.now()) {
    this.motion = motion
    this.now = now
  }

  /** 転がり始めた。`sum` は上面の合計（まだ描いていなければ `null`）。 */
  start(sum: number | null): void {
    this.reset(true, sum)
    this.motion.show(this.text, true)
  }

  /** 転がっている間に、上面の合計が変わった。 */
  change(sum: number | null): void {
    const text = textOf(sum)
    if (!this.rolling || text === this.text) {
      return
    }
    this.text = text
    const now = this.now()
    this.changedAt = [...this.changedAt.filter((at) => at > now - SumCardPacer.WINDOW_MS), now]
    this.changeCount++

    if (this.flipping) {
      this.motion.pace(this.halfMs())
      return
    }
    void this.flipUntilStable()
  }

  /** 確定した。転がっていなければ、そのまま置く。 */
  settle(sum: number | null): void {
    if (!this.rolling) {
      this.show(sum)
      return
    }
    this.rolling = false
    this.text = textOf(sum)
    if (this.flipping) {
      this.settlePending = true
      return
    }
    this.motion.settle(this.text)
  }

  /** 演出なしで、確定した見た目で置く（待機中・画面を開いたとき）。 */
  show(sum: number | null): void {
    this.reset(false, sum)
    this.motion.show(this.text, false)
  }

  private reset(rolling: boolean, sum: number | null): void {
    this.generation++
    this.rolling = rolling
    this.text = textOf(sum)
    this.changedAt = []
    this.changeCount = 0
    this.flipping = false
    this.settlePending = false
  }

  /** 最後に変わった時刻から数えて直近1秒に変わった回数で、半回転の時間を決める。 */
  private halfMs(): number {
    const last = this.changedAt.at(-1)
    const count =
      last === undefined
        ? 1
        : this.changedAt.filter((at) => at > last - SumCardPacer.WINDOW_MS).length

    return Math.max(SumCardPacer.MIN_HALF_MS, SumCardPacer.MAX_HALF_MS / count)
  }

  /** 裏返している間に変わらなくなるまで、いちばん新しい数字に裏返し続ける。 */
  private async flipUntilStable(): Promise<void> {
    const generation = this.generation
    this.flipping = true
    let seen: number
    do {
      seen = this.changeCount
      await this.motion.flip(this.text, this.halfMs())
      if (generation !== this.generation) {
        return
      }
    } while (this.changeCount !== seen)

    this.flipping = false
    if (this.settlePending) {
      this.settlePending = false
      this.motion.settle(this.text)
    }
  }
}

function textOf(sum: number | null): string {
  return sum === null ? '' : String(sum)
}
