import type { DiceCount } from '../shared/DiceCount'
import { DiceOutcome } from '../shared/DiceOutcome'
import { DieFace } from '../shared/DieFace'
import { DomainError } from '../shared/DomainError'
import { type BagSnapshot, BagState, requireBagDiceCount } from './BagState'
import { type BagParams, OutcomeMethod } from './OutcomeMethod'
import { type RandomSource, mathRandomSource, randomInt } from './RandomSource'

/** 出目生成器の保存できる形。 */
export type OutcomeSnapshot = {
  readonly method: OutcomeMethod
  /** 袋を使う方式（バッグ・ハイブリッド）で、1回でも引いていれば袋の中身。 */
  readonly bag: BagSnapshot | null
}

/**
 * 出目生成器（集約）。出目方式に従って出目の組を作る。
 *
 * バッグの中身を見せると次の出目が分かってしまうので、ホストだけが持つ。
 * ダイス数はルームの設定（DiceSettings）にあるので、振るたびに受け取る。
 */
export class OutcomeGenerator {
  private currentMethod: OutcomeMethod
  private bag: BagState | null = null
  private readonly rng: RandomSource

  constructor(method: OutcomeMethod, rng: RandomSource = mathRandomSource) {
    this.currentMethod = method
    this.rng = rng
  }

  /**
   * 保存した状態から作り直す（ホストのリロード。06 の 4）。袋の中身も続きから使う。
   * 袋があるのに袋を使わない方式なら `INVALID_VALUE` で拒否する。
   */
  static restore(
    snapshot: OutcomeSnapshot,
    rng: RandomSource = mathRandomSource,
  ): OutcomeGenerator {
    if (snapshot.bag !== null && snapshot.method.kind === 'uniform') {
      throw new DomainError('INVALID_VALUE', '袋を使わない方式なのに袋の中身がある')
    }
    const generator = new OutcomeGenerator(snapshot.method, rng)
    generator.bag = snapshot.bag === null ? null : BagState.restore(snapshot.bag)

    return generator
  }

  get method(): OutcomeMethod {
    return this.currentMethod
  }

  /** 保存できる形にする。袋の中身はゲストには送らない（ホストの保存だけに使う）。 */
  snapshot(): OutcomeSnapshot {
    return { method: this.currentMethod, bag: this.bag?.snapshot() ?? null }
  }

  /**
   * 袋の残りの数。袋を使わない方式か、まだ1回も引いていなければ `null`。
   * ゲストには見せない（Q-23）。
   */
  get bagRemainingCount(): number | null {
    return this.bag?.remainingCount ?? null
  }

  /** 出目の組を1つ作る。袋を使う方式で5個以上なら `BAG_DICE_LIMIT` で拒否する（O-1）。 */
  next(diceCount: DiceCount): DiceOutcome {
    const method = this.currentMethod
    switch (method.kind) {
      case 'uniform':
        return this.nextUniform(diceCount)
      case 'bag':
        return this.nextFromBag(method, diceCount)
      case 'hybrid':
        // 一様ランダムを選んだ回だけ振れてしまわないよう、選ぶ前に確かめる
        requireBagDiceCount(diceCount)
        return randomInt(this.rng, 100) < method.bagPercent
          ? this.nextFromBag(method, diceCount)
          : this.nextUniform(diceCount)
    }
  }

  /** 方式を変える。種類かパラメータが変わったら、袋は捨てて作り直す（O-2）。 */
  reconfigure(method: OutcomeMethod): void {
    if (OutcomeMethod.equals(this.currentMethod, method)) {
      return
    }

    this.currentMethod = method
    this.bag = null
  }

  private nextUniform(diceCount: DiceCount): DiceOutcome {
    return DiceOutcome.of(
      Array.from({ length: diceCount }, () => randomInt(this.rng, DieFace.MAX) + DieFace.MIN),
    )
  }

  private nextFromBag(method: BagParams, diceCount: DiceCount): DiceOutcome {
    let bag = this.bag

    // ダイス数が変わったら作り直す（O-2）。作れなければ（O-1）、前の袋はそのまま残す。
    if (bag === null || bag.diceCount !== diceCount) {
      bag = BagState.create(diceCount, method.setCount, this.rng)
      this.bag = bag
    }

    // 引く前に補充するので、空の袋から引くことはない（O-3）。
    if (bag.remainingCount <= method.refillThreshold) {
      bag.refill(method.refillSetCount, this.rng)
    }

    return bag.draw()
  }
}
