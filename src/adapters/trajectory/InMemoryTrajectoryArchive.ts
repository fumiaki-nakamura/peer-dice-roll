import type { TrajectoryArchive } from '../../application/ports/Trajectory'
import type { RollId } from '../../domain/shared/RollId'

/**
 * メモリ上の軌跡保存庫（テスト用）。本物は IndexedDB の保存庫（`IndexedDbTrajectoryArchive`）。
 *
 * 本物はメモリに軌跡を溜めないための置き場所（09 の6）なので、アプリでは使わない。
 * 上限を指定すると、超えたら古いものから消す（消えた記録は見直せない）。
 */
export class InMemoryTrajectoryArchive implements TrajectoryArchive {
  private readonly payloads = new Map<RollId, ArrayBuffer>()
  private readonly maxEntries: number

  constructor(params: { maxEntries?: number } = {}) {
    this.maxEntries = params.maxEntries ?? Number.POSITIVE_INFINITY
  }

  async save(rollId: RollId, payload: ArrayBuffer): Promise<boolean> {
    this.payloads.delete(rollId)
    this.payloads.set(rollId, payload)
    for (const oldest of this.payloads.keys()) {
      if (this.payloads.size <= this.maxEntries) {
        break
      }
      this.payloads.delete(oldest)
    }

    return true
  }

  async load(rollId: RollId): Promise<ArrayBuffer | null> {
    return this.payloads.get(rollId) ?? null
  }

  async list(): Promise<RollId[]> {
    return [...this.payloads.keys()]
  }

  async clear(): Promise<void> {
    this.payloads.clear()
  }
}
