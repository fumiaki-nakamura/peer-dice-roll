import {
  encodePlaceholderTrajectory,
  placeholderHeaders,
} from '../../../adapters/trajectory/PlaceholderTrajectory'
import type { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import type { DiceCount } from '../../../domain/shared/DiceCount'
import { DieFace } from '../../../domain/shared/DieFace'
import type { FormatVersion } from '../../../domain/shared/FormatVersion'
import type { PhysicsSimulator, SimulationResult, TrajectoryHeaders } from '../../ports/Trajectory'

/*
 * テスト用の偽の軌跡。暫定の軌跡の形式（ヘッダーだけの小さなバイナリ）を使う。
 */

/** 軌跡のヘッダーを読み書きする（暫定の形式）。 */
export const fakeHeaders: TrajectoryHeaders = placeholderHeaders

/** 偽の物理シミュレーション。呼ばれた順に記録し、指定した回だけ事前選別で落とす。手で結果を返させることもできる。 */
export class FakeSimulator implements PhysicsSimulator {
  readonly calls: { seed: AnimationSeed; diceCount: DiceCount }[] = []
  /** 事前選別で落とす呼び出し（1始まりの番号）。 */
  readonly rejected = new Set<number>()
  /** すべての呼び出しを事前選別で落とす。 */
  rejectAll = false
  /** true なら、`release()` を呼ぶまで結果を返さない。 */
  manual = false
  private readonly waiting: (() => void)[] = []
  private readonly formatVersion: FormatVersion

  constructor(formatVersion: FormatVersion) {
    this.formatVersion = formatVersion
  }

  async simulate(seed: AnimationSeed, diceCount: DiceCount): Promise<SimulationResult | null> {
    this.calls.push({ seed, diceCount })
    const call = this.calls.length
    if (this.manual) {
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    }
    if (this.rejectAll || this.rejected.has(call)) {
      return null
    }

    return {
      payload: encodePlaceholderTrajectory(this.formatVersion, diceCount, seed),
      trajectory: {
        formatVersion: this.formatVersion,
        diceCount,
        naturalFaces: Array.from({ length: diceCount }, () => DieFace.of(1)),
        frameCount: 180,
        durationMs: 3000,
        seed,
      },
    }
  }

  /** 待たせているシミュレーションの結果を返させる。 */
  release(): void {
    for (const resolve of this.waiting.splice(0)) {
      resolve()
    }
  }
}
