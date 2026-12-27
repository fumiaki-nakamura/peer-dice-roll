import type { Brand } from './brand'
import { requireUuidV4 } from './uuid'

/**
 * ルームの中でプレイヤーを識別する ID（UUID v4）。入室・複製のときにホストが作る。
 * 再接続では端末 ID から引き直すので、端末には保存しない。
 */
export type PlayerId = Brand<string, 'PlayerId'>

export const PlayerId = {
  /** 大文字は小文字にそろえる。UUID v4 の形でなければ `INVALID_VALUE` で拒否する。 */
  of(value: string): PlayerId {
    return requireUuidV4('プレイヤー ID', value) as PlayerId
  },
}
