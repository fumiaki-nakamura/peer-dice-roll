import { describe, expect, it } from 'vitest'
import { DiceCount } from '../../shared/DiceCount'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { OutcomeGenerator } from '../OutcomeGenerator'
import { BagMethod, HybridMethod, UniformMethod } from '../OutcomeMethod'
import { countOutcomes } from './countOutcomes'
import { seededRandom, sequenceRandom } from './fakeRandom'

const one = DiceCount.of(1)
const two = DiceCount.of(2)

function drawMany(generator: OutcomeGenerator, diceCount: DiceCount, times: number) {
  return Array.from({ length: times }, () => generator.next(diceCount))
}

describe('OutcomeGenerator（一様ランダム）', () => {
  it('乱数を 1〜6 の目に割り当てる', () => {
    const generator = new OutcomeGenerator(UniformMethod.create(), sequenceRandom([0, 0.5, 0.999]))

    expect(generator.next(DiceCount.of(3)).faces).toEqual([1, 4, 6])
  })

  it('ダイス数の分だけ、1〜6 の目を出す', () => {
    const generator = new OutcomeGenerator(UniformMethod.create(), seededRandom(1))
    const outcomes = drawMany(generator, DiceCount.of(10), 100)
    const faces = new Set(outcomes.flatMap((outcome) => outcome.faces))

    expect(outcomes.every((outcome) => outcome.faces.length === 10)).toBe(true)
    expect([...faces].sort()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('袋を持たない', () => {
    const generator = new OutcomeGenerator(UniformMethod.create(), seededRandom(1))
    generator.next(two)

    expect(generator.bagRemainingCount).toBeNull()
  })
})

describe('OutcomeGenerator（バッグ）', () => {
  it('1組なら、36回で2個の全パターンがちょうど1回ずつ出る', () => {
    const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
    const counts = countOutcomes(drawMany(generator, two, 36))

    expect(counts.size).toBe(36)
    expect([...counts.values()].every((count) => count === 1)).toBe(true)
  })

  it('最初に引くまで袋はない', () => {
    const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))

    expect(generator.bagRemainingCount).toBeNull()
    generator.next(two)
    expect(generator.bagRemainingCount).toBe(35)
  })

  describe('引く前の補充（O-3）', () => {
    it('閾値0なら、空になった次に引く前に補充する', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
      drawMany(generator, one, 6)
      expect(generator.bagRemainingCount).toBe(0)

      generator.next(one)
      expect(generator.bagRemainingCount).toBe(5)
    })

    it('残りが閾値以下なら、補充してから引く', () => {
      const generator = new OutcomeGenerator(
        BagMethod.create({ refillThreshold: 2, refillSetCount: 3 }),
        seededRandom(1),
      )
      drawMany(generator, one, 3)
      expect(generator.bagRemainingCount).toBe(3)

      generator.next(one)
      expect(generator.bagRemainingCount).toBe(2)

      generator.next(one)
      expect(generator.bagRemainingCount).toBe(2 + 18 - 1)
    })

    it('何回引いても、各パターンは同じ回数ずつ出る', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
      const counts = countOutcomes(drawMany(generator, two, 36 * 5))

      expect([...counts.values()].every((count) => count === 5)).toBe(true)
    })
  })

  describe('5個以上（O-1）', () => {
    it('バッグ方式では振れない', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))

      expectDomainError(() => generator.next(DiceCount.of(5)), 'BAG_DICE_LIMIT')
      expect(generator.next(DiceCount.of(4)).faces).toHaveLength(4)
    })

    it('拒否しても、前の袋は残る', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
      generator.next(two)

      expectDomainError(() => generator.next(DiceCount.of(5)), 'BAG_DICE_LIMIT')
      expect(generator.bagRemainingCount).toBe(35)
    })
  })

  describe('袋の作り直し（O-2）', () => {
    it('ダイス数が変わったら作り直す。戻しても前の袋の続きにはならない', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
      drawMany(generator, two, 10)
      expect(generator.bagRemainingCount).toBe(26)

      generator.next(DiceCount.of(3))
      expect(generator.bagRemainingCount).toBe(215)

      generator.next(two)
      expect(generator.bagRemainingCount).toBe(35)
    })

    it('方式のパラメータが変わったら作り直す', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
      drawMany(generator, two, 10)

      generator.reconfigure(BagMethod.create({ setCount: 2 }))
      expect(generator.bagRemainingCount).toBeNull()
      generator.next(two)
      expect(generator.bagRemainingCount).toBe(71)
    })

    it('同じ方式を設定し直しても、袋はそのまま', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
      drawMany(generator, two, 10)

      generator.reconfigure(BagMethod.create())
      expect(generator.bagRemainingCount).toBe(26)
    })

    it('一様ランダムに切り替えたら袋を捨てる', () => {
      const generator = new OutcomeGenerator(BagMethod.create(), seededRandom(1))
      generator.next(two)

      generator.reconfigure(UniformMethod.create())
      expect(generator.method).toEqual({ kind: 'uniform' })
      expect(generator.bagRemainingCount).toBeNull()
    })
  })
})

describe('OutcomeGenerator（ハイブリッド）', () => {
  it('決めた割合だけ袋から引き、残りは一様ランダムで決める（一様の回は袋を減らさない）', () => {
    // 組数を多くして、途中で補充されないようにする（36 × 100 = 3,600）
    const generator = new OutcomeGenerator(
      HybridMethod.create({ bagPercent: 70, setCount: 100 }),
      seededRandom(1),
    )
    drawMany(generator, two, 2000)

    const drawn = 3600 - generator.bagRemainingCount!
    expect(drawn / 2000).toBeGreaterThan(0.66)
    expect(drawn / 2000).toBeLessThan(0.74)
  })

  it('100% なら必ず袋から引き、0% なら袋を使わない', () => {
    const all = new OutcomeGenerator(HybridMethod.create({ bagPercent: 100 }), seededRandom(1))
    expect(new Set(drawMany(all, two, 36).map((outcome) => outcome.faces.join())).size).toBe(36)

    const none = new OutcomeGenerator(HybridMethod.create({ bagPercent: 0 }), seededRandom(1))
    drawMany(none, two, 36)
    expect(none.bagRemainingCount).toBeNull()
  })

  it('5個以上は、一様ランダムを選ぶ回でも拒否する（O-1）', () => {
    const generator = new OutcomeGenerator(HybridMethod.create({ bagPercent: 0 }), seededRandom(1))

    expectDomainError(() => generator.next(DiceCount.of(5)), 'BAG_DICE_LIMIT')
  })

  it('作り直しても、割合と袋の続きを引き継ぐ', () => {
    const original = new OutcomeGenerator(HybridMethod.create(), seededRandom(3))
    drawMany(original, two, 10)

    const restored = OutcomeGenerator.restore(JSON.parse(JSON.stringify(original.snapshot())))

    expect(restored.method).toEqual(original.method)
    expect(restored.snapshot()).toEqual(original.snapshot())
  })
})

describe('OutcomeGenerator（乱数源の差し替え。O-5）', () => {
  it.each([
    ['一様ランダム', UniformMethod.create()],
    ['バッグ', BagMethod.create()],
  ])('%s: 同じ乱数列なら、同じ出目の列になる', (_, method) => {
    const a = new OutcomeGenerator(method, seededRandom(42))
    const b = new OutcomeGenerator(method, seededRandom(42))

    expect(drawMany(a, two, 50)).toEqual(drawMany(b, two, 50))
  })
})

describe('OutcomeGenerator の保存と復元（ホストのリロード）', () => {
  it('バッグ方式: 作り直すと、袋の続きから同じ順に出る', () => {
    const original = new OutcomeGenerator(BagMethod.create({ setCount: 2 }), seededRandom(3))
    drawMany(original, two, 5)

    const restored = OutcomeGenerator.restore(
      JSON.parse(JSON.stringify(original.snapshot())),
      seededRandom(99),
    )

    expect(restored.method).toEqual(original.method)
    expect(restored.bagRemainingCount).toBe(67)
    expect(drawMany(restored, two, 67)).toEqual(drawMany(original, two, 67))
  })

  it('まだ引いていない・一様ランダムなら、袋はない', () => {
    expect(new OutcomeGenerator(BagMethod.create()).snapshot()).toEqual({
      method: BagMethod.create(),
      bag: null,
    })
    expect(new OutcomeGenerator(UniformMethod.create()).snapshot().bag).toBeNull()
  })

  it('バッグ方式でないのに袋の中身があれば拒否する', () => {
    expectDomainError(
      () =>
        OutcomeGenerator.restore({
          method: UniformMethod.create(),
          bag: { diceCount: two, remaining: [0] },
        }),
      'INVALID_VALUE',
    )
  })
})
