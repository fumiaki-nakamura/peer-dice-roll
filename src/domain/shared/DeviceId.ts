import type { Brand } from './brand'
import { requireUuidV4 } from './uuid'

/**
 * 端末を識別する永続的な ID（UUID v4）。PeerJS の ID とは別物で、再接続しても変わらない。
 * 作るのは端末設定を保存するアダプタ（初回起動時）で、ドメインは受け取って確かめるだけ。
 */
export type DeviceId = Brand<string, 'DeviceId'>

export const DeviceId = {
  /** 大文字は小文字にそろえる。UUID v4 の形でなければ `INVALID_VALUE` で拒否する。 */
  of(value: string): DeviceId {
    return requireUuidV4('端末 ID', value) as DeviceId
  },
}
