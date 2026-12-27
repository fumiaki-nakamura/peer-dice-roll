import type { Brand } from './brand'
import { requireUuidV4 } from './uuid'

/** ルームを識別する ID（UUID v4）。ルームを開くときにホストが作る。履歴の連鎖ハッシュの初期値にも使う（H-6）。 */
export type RoomId = Brand<string, 'RoomId'>

export const RoomId = {
  /** 大文字は小文字にそろえる。UUID v4 の形でなければ `INVALID_VALUE` で拒否する。 */
  of(value: string): RoomId {
    return requireUuidV4('ルーム ID', value) as RoomId
  },
}
