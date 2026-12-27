import type { KeyValueStorage } from '../LocalStorageStores'

/** メモリ上の Web Storage（テスト用）。`failWrites` で、容量超過などで書けない状態にできる。 */
export class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>()
  failWrites = false

  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) {
      throw new Error('QuotaExceededError')
    }
    this.items.set(key, value)
  }

  removeItem(key: string): void {
    this.items.delete(key)
  }
}
