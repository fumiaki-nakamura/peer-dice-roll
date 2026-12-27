import { describe, expect, it } from 'vitest'
import { type SumCardMotion, SumCardPacer } from '../sumCardPacer'

/** 呼ばれたことを記録する。裏返しは `finishFlip` を呼ぶまで終わらない。 */
class FakeMotion implements SumCardMotion {
  readonly calls: string[] = []
  private finishers: (() => void)[] = []

  show(text: string, rolling: boolean): void {
    this.calls.push(`show ${text} ${rolling ? 'rolling' : 'settled'}`)
    // 裏返している途中なら打ち切る
    this.finishers.splice(0).forEach((finish) => finish())
  }

  flip(text: string, halfMs: number): Promise<void> {
    this.calls.push(`flip ${text} ${halfMs}`)

    return new Promise((resolve) => this.finishers.push(resolve))
  }

  pace(halfMs: number): void {
    this.calls.push(`pace ${halfMs}`)
  }

  settle(text: string): void {
    this.calls.push(`settle ${text}`)
  }

  /** 今の裏返しを終える。 */
  async finishFlip(): Promise<void> {
    this.finishers.shift()?.()
    // 裏返しを待っている側を進める
    await Promise.resolve()
    await Promise.resolve()
  }
}

function setup() {
  const motion = new FakeMotion()
  let now = 0
  const pacer = new SumCardPacer(motion, () => now)

  return {
    motion,
    pacer,
    advance: (ms: number) => {
      now += ms
    },
  }
}

describe('SumCardPacer', () => {
  it('転がり始めたら転がり中の見た目で置き、合計が変わったら裏返す', async () => {
    const { motion, pacer } = setup()

    pacer.start(7)
    pacer.change(7)
    pacer.change(9)
    await motion.finishFlip()
    pacer.settle(9)

    expect(motion.calls).toEqual(['show 7 rolling', 'flip 9 500', 'settle 9'])
  })

  it('直近1秒に変わった回数が多いほど速く裏返す（半回転 500ms〜24ms）', async () => {
    const { motion, pacer, advance } = setup()
    pacer.start(2)

    pacer.change(3)
    advance(100)
    pacer.change(4)
    advance(100)
    pacer.change(5)
    expect(motion.calls).toEqual([
      'show 2 rolling',
      'flip 3 500',
      'pace 250',
      'pace 166.66666666666666',
    ])

    // 1秒より前の変化は数えない
    advance(950)
    pacer.change(6)
    expect(motion.calls.at(-1)).toBe('pace 250')

    for (let i = 0; i < 30; i++) {
      advance(10)
      pacer.change(i % 2 === 0 ? 7 : 8)
    }
    expect(motion.calls.at(-1)).toBe(`pace ${SumCardPacer.MIN_HALF_MS}`)
  })

  it('裏返している間に変わったら、裏返し終えてから、いちばん新しい数字にもう一度裏返す', async () => {
    const { motion, pacer, advance } = setup()
    pacer.start(2)

    pacer.change(3)
    advance(100)
    pacer.change(4)
    advance(100)
    pacer.change(5)
    await motion.finishFlip()
    expect(motion.calls.at(-1)).toBe('flip 5 166.66666666666666')

    // 変わらなければ、もう裏返さない
    await motion.finishFlip()
    pacer.change(6)
    expect(motion.calls.at(-1)).toMatch(/^flip 6 /)
  })

  it('裏返している間に確定したら、裏返し終えてから確定した見た目にする', async () => {
    const { motion, pacer } = setup()
    pacer.start(2)
    pacer.change(3)

    pacer.settle(3)
    expect(motion.calls).toEqual(['show 2 rolling', 'flip 3 500'])
    await motion.finishFlip()
    expect(motion.calls.at(-1)).toBe('settle 3')
  })

  it('上面の合計が届かないまま確定したら（描画の準備ができていない・軌跡が届かない）、確定した合計を置く', () => {
    const { motion, pacer } = setup()

    pacer.start(null)
    pacer.settle(8)

    expect(motion.calls).toEqual(['show  rolling', 'settle 8'])
  })

  it('裏返している途中で次が転がり始めたら、前の続きは止める', async () => {
    const { motion, pacer } = setup()
    pacer.start(2)
    pacer.change(3)
    pacer.change(4)
    pacer.settle(4)

    pacer.start(5)
    await motion.finishFlip()

    expect(motion.calls).toEqual(['show 2 rolling', 'flip 3 500', 'pace 250', 'show 5 rolling'])
  })

  it('転がっていないときは、変化を無視し、確定もそのまま置く', () => {
    const { motion, pacer } = setup()

    pacer.show(6)
    pacer.change(7)
    pacer.settle(8)

    expect(motion.calls).toEqual(['show 6 settled', 'show 8 settled'])
  })
})
