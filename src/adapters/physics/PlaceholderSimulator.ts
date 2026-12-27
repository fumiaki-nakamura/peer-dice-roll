import type { PhysicsSimulator, SimulationResult } from '../../application/ports/Trajectory'
import type { AnimationSeed } from '../../domain/shared/AnimationSeed'
import type { DiceCount } from '../../domain/shared/DiceCount'
import type { FormatVersion } from '../../domain/shared/FormatVersion'
import {
  encodePlaceholderTrajectory,
  placeholderNaturalFaces,
} from '../trajectory/PlaceholderTrajectory'

/**
 * 物理演算をしない、すぐ終わるシミュレーション。アプリでは本物（`CannonWorkerSimulator`）を使い、
 * これは結合テストで使う（本物は1件に数十ミリ秒かかり、通信やルームのテストには要らないため）。
 *
 * 物理演算はせず、演出シードから「自然な出目」を決め、演出の長さは固定にする。事前選別では捨てない。
 * 計算がほとんどないので、Web Worker には入れない（I-1 は本物の物理シミュレーションの決まり）。
 * 出目はホストの出目生成器が決めるので（出目先行。方針2）、ここで決める「自然な出目」は結果に影響しない。
 */
export class PlaceholderSimulator implements PhysicsSimulator {
  private readonly formatVersion: FormatVersion
  private readonly durationMs: number

  constructor(params: {
    formatVersion: FormatVersion
    /** 演出の長さ（ミリ秒）。ロール中の長さ（R-26）に使われる。 */
    durationMs?: number
  }) {
    this.formatVersion = params.formatVersion
    this.durationMs = params.durationMs ?? 1500
  }

  async simulate(seed: AnimationSeed, diceCount: DiceCount): Promise<SimulationResult> {
    return {
      payload: encodePlaceholderTrajectory(this.formatVersion, diceCount, seed),
      trajectory: {
        formatVersion: this.formatVersion,
        diceCount,
        naturalFaces: placeholderNaturalFaces(seed, diceCount),
        frameCount: 1,
        durationMs: this.durationMs,
        seed,
      },
    }
  }
}
