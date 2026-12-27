import { requireIntegerInRange } from '../shared/assert'
import type { DiceCount } from '../shared/DiceCount'
import { DiceOutcome } from '../shared/DiceOutcome'
import { DieFace } from '../shared/DieFace'
import { DomainError } from '../shared/DomainError'
import { BagMethod } from './OutcomeMethod'
import { type RandomSource, randomInt } from './RandomSource'

/** ダイス数ごとの全パターン（6^n 通り）。中身は凍結してあるので、何組入れても同じものを使い回す。 */
const combinationsCache = new Map<DiceCount, readonly DiceOutcome[]>()

function combinationsOf(diceCount: DiceCount): readonly DiceOutcome[] {
  const cached = combinationsCache.get(diceCount)
  if (cached !== undefined) {
    return cached
  }

  let faceLists: DieFace[][] = [[]]
  for (let i = 0; i < diceCount; i++) {
    faceLists = faceLists.flatMap((faces) => DieFace.ALL.map((face) => [...faces, face]))
  }
  const combinations = Object.freeze(faceLists.map((faces) => DiceOutcome.of(faces)))
  combinationsCache.set(diceCount, combinations)

  return combinations
}

/** 出目の組の番号（出目から1を引いた値を、6進数の各桁とみたもの）。全パターンの並び順と一致する。 */
function indexOf(outcome: DiceOutcome): number {
  return outcome.faces.reduce((index, face) => index * DieFace.MAX + (face - DieFace.MIN), 0)
}

/**
 * 袋の中身を保存できる形（ホストのリロードに備える。06 の 4）。
 * 各組み合わせは番号で持つ（最大 1,296 通り × 100 組でも、数値の配列なら小さい）。並び順は引く順の逆。
 */
export type BagSnapshot = {
  readonly diceCount: DiceCount
  readonly remaining: readonly number[]
}

/** Fisher–Yates でその場でシャッフルする。 */
function shuffle(items: unknown[], rng: RandomSource): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1)
    ;[items[i], items[j]] = [items[j], items[i]]
  }
}

/** バッグ方式で振れるダイス数か（O-1）。 */
export function requireBagDiceCount(diceCount: DiceCount): void {
  if (diceCount > BagMethod.MAX_DICE_COUNT) {
    throw new DomainError(
      'BAG_DICE_LIMIT',
      `バッグ方式で振れるダイスは ${BagMethod.MAX_DICE_COUNT} 個まで: ${diceCount}`,
    )
  }
}

/**
 * バッグ方式の袋の中身。
 *
 * 中身を見せると次の出目が分かってしまうので、ホストの出目生成器だけが持つ。
 * 旧実装は Web Worker で非同期に作っていたが、最大でも 1,296 通り × 100 組なので同期で作る。
 */
export class BagState {
  readonly diceCount: DiceCount
  private readonly remaining: DiceOutcome[] = []

  private constructor(diceCount: DiceCount) {
    this.diceCount = diceCount
  }

  /** `setCount` 組分の全パターンをシャッフルして入れた袋を作る。ダイス数は4個まで（O-1）。 */
  static create(diceCount: DiceCount, setCount: number, rng: RandomSource): BagState {
    requireBagDiceCount(diceCount)

    const bag = new BagState(diceCount)
    bag.refill(setCount, rng)

    return bag
  }

  /** 保存した中身から作り直す。番号が範囲外なら `INVALID_VALUE` で拒否する。 */
  static restore(snapshot: BagSnapshot): BagState {
    requireBagDiceCount(snapshot.diceCount)
    const combinations = combinationsOf(snapshot.diceCount)

    const bag = new BagState(snapshot.diceCount)
    for (const index of snapshot.remaining) {
      requireIntegerInRange('袋の中身の番号', index, 0, combinations.length - 1)
      bag.remaining.push(combinations[index]!)
    }

    return bag
  }

  /** 保存できる形にする。 */
  snapshot(): BagSnapshot {
    return { diceCount: this.diceCount, remaining: this.remaining.map(indexOf) }
  }

  get remainingCount(): number {
    return this.remaining.length
  }

  /** 1つ引いて取り除く。空の袋から引かないよう、補充は引く前に出目生成器が行う（O-3）。 */
  draw(): DiceOutcome {
    const outcome = this.remaining.pop()
    if (outcome === undefined) {
      throw new Error('空の袋から引こうとした')
    }

    return outcome
  }

  /** `setCount` 組分の全パターンを足し、残りとまとめてシャッフルし直す。 */
  refill(setCount: number, rng: RandomSource): void {
    requireIntegerInRange('setCount', setCount, BagMethod.SET_COUNT_MIN, BagMethod.SET_COUNT_MAX)

    const combinations = combinationsOf(this.diceCount)
    for (let i = 0; i < setCount; i++) {
      this.remaining.push(...combinations)
    }
    shuffle(this.remaining, rng)
  }
}
