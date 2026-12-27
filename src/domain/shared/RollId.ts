import type { Brand } from './brand'
import { requireUuidV4 } from './uuid'

/** ロール記録を識別する ID（UUID v4）。ロールのときにホストが作る。再生済みの軌跡の保存のキーにも使う。 */
export type RollId = Brand<string, 'RollId'>

export const RollId = {
  /** 大文字は小文字にそろえる。UUID v4 の形でなければ `INVALID_VALUE` で拒否する。 */
  of(value: string): RollId {
    return requireUuidV4('ロール ID', value) as RollId
  },
}
