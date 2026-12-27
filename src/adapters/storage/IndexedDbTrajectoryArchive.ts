import type { TrajectoryArchive } from '../../application/ports/Trajectory'
import type { RollId } from '../../domain/shared/RollId'

/** 軌跡を入れる場所の名前（DB の中）。 */
const STORE = 'trajectories'
const VERSION = 1

/**
 * 再生が終わった軌跡を、各端末の IndexedDB に保存する（07 の `IndexedDbTrajectoryArchive`。09 の6、Q-53）。
 * キーは記録の `rollId`、値はエンコード済みのバイナリ（`ArrayBuffer`）のまま。
 *
 * - DB 名には保存の接頭辞を付ける（`<接頭辞>-trajectories`。07 の 4.2）
 * - 使えないとき（IndexedDB がない・開けない・容量超過・プライベートブラウズなど）は、エラーにせず
 *   「保存できなかった」「ない」として扱う。その記録は見直せないだけにする
 * - 保存・読み込みの結果を、呼び出し元に返したら何も持たない（A-5）。DB の接続だけを持つ
 */
export class IndexedDbTrajectoryArchive implements TrajectoryArchive {
  private readonly factory: IDBFactory | undefined
  private readonly name: string
  private readonly diagnostic: (message: string) => void
  /** 開いた DB。開けなければ `null`。最初に使うときに開く。 */
  private database: Promise<IDBDatabase | null> | null = null

  constructor(params: {
    /** `window.indexedDB`。ない環境では `undefined`。 */
    indexedDB: IDBFactory | undefined
    /** 接頭辞を付けた DB 名。 */
    name: string
    diagnostic?: (message: string) => void
  }) {
    this.factory = params.indexedDB
    this.name = params.name
    this.diagnostic = params.diagnostic ?? (() => {})
  }

  async save(rollId: RollId, payload: ArrayBuffer): Promise<boolean> {
    return (await this.transact('readwrite', (store) => store.put(payload, rollId))) !== null
  }

  async load(rollId: RollId): Promise<ArrayBuffer | null> {
    const found = await this.transact('readonly', (store) => store.get(rollId))

    return found?.result instanceof ArrayBuffer ? found.result : null
  }

  async list(): Promise<RollId[]> {
    const found = await this.transact('readonly', (store) => store.getAllKeys())

    return (found?.result ?? []).filter((key): key is RollId => typeof key === 'string')
  }

  async clear(): Promise<void> {
    await this.transact('readwrite', (store) => store.clear())
  }

  /** 開いた接続を閉じる（テストの後片付けなど）。 */
  async close(): Promise<void> {
    const database = await this.database
    database?.close()
    this.database = null
  }

  /**
   * 1つの要求をトランザクションで行い、終わったら（書き込みは確定してから）要求の結果を返す。
   * 失敗したら `null`。
   */
  private async transact<T>(
    mode: IDBTransactionMode,
    request: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<{ result: T } | null> {
    const database = await this.open()
    if (database === null) {
      return null
    }

    return new Promise((resolve) => {
      let transaction: IDBTransaction
      let pending: IDBRequest<T>
      try {
        transaction = database.transaction(STORE, mode)
        pending = request(transaction.objectStore(STORE))
      } catch (error) {
        this.diagnostic(`軌跡保存庫を使えなかった: ${String(error)}`)
        resolve(null)
        return
      }
      transaction.oncomplete = () => resolve({ result: pending.result })
      transaction.onabort = () => {
        this.diagnostic(`軌跡保存庫の操作が取り消された: ${String(transaction.error)}`)
        resolve(null)
      }
    })
  }

  private open(): Promise<IDBDatabase | null> {
    this.database ??= new Promise((resolve) => {
      const factory = this.factory
      if (factory === undefined) {
        this.diagnostic('IndexedDB がないので、軌跡を保存しない（見直せない）')
        resolve(null)
        return
      }
      let request: IDBOpenDBRequest
      try {
        request = factory.open(this.name, VERSION)
      } catch (error) {
        this.diagnostic(`軌跡保存庫を開けなかった: ${String(error)}`)
        resolve(null)
        return
      }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE)
        }
      }
      request.onsuccess = () => {
        const database = request.result
        // ほかのタブが新しい版で開こうとしたら、邪魔しないよう閉じる（次に使うときに開き直す）
        database.onversionchange = () => {
          database.close()
          this.database = null
        }
        resolve(database)
      }
      request.onerror = () => {
        this.diagnostic(`軌跡保存庫を開けなかった: ${String(request.error)}`)
        resolve(null)
      }
    })

    return this.database
  }
}
