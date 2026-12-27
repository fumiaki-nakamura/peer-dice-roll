import * as v from 'valibot'
import type {
  DevicePreferences,
  GuestSessionStore,
  PreferencesStore,
  RoomStore,
  SavedGuestSession,
  SavedRoom,
  SavedSolo,
  SoloStore,
} from '../../application/ports/Storage'
import type { DeviceId } from '../../domain/shared/DeviceId'
import {
  preferencesSchema,
  savedGuestSessionSchema,
  savedRoomSchema,
  savedSoloSchema,
} from './storageSchemas'

/** Web Storage（localStorage）のうち、使う部分。テストでは偽物を渡す。 */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** 保存の形式の版。形式を変えたら上げる（前の版の保存は読まない）。 */
const STORAGE_VERSION = 1

/**
 * 接頭辞付きのキーで、版を付けた JSON を読み書きする（07 の 4.2）。
 * 同じオリジンのほかのページと localStorage を共有するので、`localStorage.clear()` は使わず、自分のキーだけを消す。
 */
class PrefixedJsonStorage {
  private readonly storage: KeyValueStorage
  private readonly prefix: string
  private readonly diagnostic: (message: string) => void

  constructor(params: {
    storage: KeyValueStorage
    /** `VITE_STORAGE_PREFIX`。空にはできない（接頭辞なしで保存してしまうのを防ぐ）。 */
    prefix: string
    diagnostic?: (message: string) => void
  }) {
    if (params.prefix.trim() === '') {
      throw new Error('保存のキーの接頭辞が空')
    }
    this.storage = params.storage
    this.prefix = params.prefix
    this.diagnostic = params.diagnostic ?? (() => {})
  }

  /** 読めない・壊れている・版が違う・スキーマに合わなければ `null`。 */
  read<T>(name: string, schema: v.GenericSchema<unknown, T>): T | null {
    let raw: string | null
    try {
      raw = this.storage.getItem(this.key(name))
    } catch (error) {
      this.diagnostic(`${name} を読めなかった: ${String(error)}`)
      return null
    }
    if (raw === null) {
      return null
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      this.diagnostic(`${name} の保存が壊れている`)
      return null
    }
    const envelope = v.safeParse(
      v.object({ version: v.literal(STORAGE_VERSION), data: v.unknown() }),
      parsed,
    )
    if (!envelope.success) {
      this.diagnostic(`${name} の保存の形式が違う`)
      return null
    }
    const result = v.safeParse(schema, envelope.output.data)
    if (!result.success) {
      this.diagnostic(`${name} の保存の中身が正しくない`)
      return null
    }

    return result.output
  }

  write(name: string, data: unknown): void {
    try {
      this.storage.setItem(this.key(name), JSON.stringify({ version: STORAGE_VERSION, data }))
    } catch (error) {
      // 容量超過・プライベートブラウズなど。保存できないだけにする（09 の 6 と同じ扱い）
      this.diagnostic(`${name} を保存できなかった: ${String(error)}`)
    }
  }

  remove(name: string): void {
    try {
      this.storage.removeItem(this.key(name))
    } catch (error) {
      this.diagnostic(`${name} を消せなかった: ${String(error)}`)
    }
  }

  private key(name: string): string {
    return `${this.prefix}:${name}`
  }
}

type StoreParams = ConstructorParameters<typeof PrefixedJsonStorage>[0]

/** 端末設定（07 の `LocalStoragePreferences`）。キーは `<接頭辞>:preferences`。 */
export class LocalStoragePreferences implements PreferencesStore {
  private readonly store: PrefixedJsonStorage
  private readonly generateDeviceId: () => DeviceId

  constructor(
    params: StoreParams & {
      /** 端末 ID（UUID v4）を作る関数。 */ generateDeviceId: () => DeviceId
    },
  ) {
    this.store = new PrefixedJsonStorage(params)
    this.generateDeviceId = params.generateDeviceId
  }

  load(): DevicePreferences {
    const saved = this.store.read('preferences', preferencesSchema)
    if (saved !== null) {
      return saved
    }

    const created: DevicePreferences = {
      deviceId: this.generateDeviceId(),
      playerName: '',
      soundEnabled: true,
      locale: null,
      renderQuality: null,
    }
    this.save(created)

    return created
  }

  save(preferences: DevicePreferences): void {
    this.store.write('preferences', preferences)
  }
}

/** ホストのルーム（07 の `LocalStorageRoomStore`）。キーは `<接頭辞>:room`。 */
export class LocalStorageRoomStore implements RoomStore {
  private readonly store: PrefixedJsonStorage

  constructor(params: StoreParams) {
    this.store = new PrefixedJsonStorage(params)
  }

  load(): SavedRoom | null {
    return this.store.read('room', savedRoomSchema)
  }

  save(saved: SavedRoom): void {
    this.store.write('room', saved)
  }

  clear(): void {
    this.store.remove('room')
  }
}

/** ソロ（プレイヤー・手番・履歴・出目生成器）。キーは `<接頭辞>:solo`。ホストの保存とは別に持つ。 */
export class LocalStorageSoloStore implements SoloStore {
  private readonly store: PrefixedJsonStorage

  constructor(params: StoreParams) {
    this.store = new PrefixedJsonStorage(params)
  }

  load(): SavedSolo | null {
    return this.store.read('solo', savedSoloSchema)
  }

  save(saved: SavedSolo): void {
    this.store.write('solo', saved)
  }
}

/** ゲストのセッション（07 の `LocalStorageGuestSession`）。キーは `<接頭辞>:guest`。 */
export class LocalStorageGuestSession implements GuestSessionStore {
  private readonly store: PrefixedJsonStorage

  constructor(params: StoreParams) {
    this.store = new PrefixedJsonStorage(params)
  }

  load(): SavedGuestSession | null {
    return this.store.read('guest', savedGuestSessionSchema)
  }

  save(session: SavedGuestSession): void {
    this.store.write('guest', session)
  }

  clear(): void {
    this.store.remove('guest')
  }
}
