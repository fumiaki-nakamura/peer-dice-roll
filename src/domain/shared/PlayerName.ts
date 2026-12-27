import type { Brand } from './brand'
import { DomainError } from './DomainError'

/** 一覧や履歴に表示するプレイヤーの名前。翻訳しない（利用者が入れた文字列のまま）。 */
export type PlayerName = Brand<string, 'PlayerName'>

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const CONTROL_CHARACTER = /\p{Cc}/u

/** 見た目の1文字（書記素）ごとに分ける。絵文字の結合などを途中で切らないため。 */
function graphemesOf(value: string): string[] {
  return Array.from(segmenter.segment(value), (segment) => segment.segment)
}

export const PlayerName = {
  /**
   * 最大文字数（書記素の数）。表示幅は UI で測る。ドメインは文字数の上限だけを持つ（03 の生成規則）。
   */
  MAX_LENGTH: 16,

  /** 前後の空白を除く。空・長すぎる・制御文字（改行など）を含むなら `INVALID_NAME` で拒否する（R-3）。 */
  of(value: string): PlayerName {
    const trimmed = value.trim()
    const length = graphemesOf(trimmed).length
    if (length === 0 || length > PlayerName.MAX_LENGTH || CONTROL_CHARACTER.test(trimmed)) {
      throw new DomainError(
        'INVALID_NAME',
        `プレイヤー名は1〜${PlayerName.MAX_LENGTH}文字で、制御文字を含めない: ${JSON.stringify(value)}`,
      )
    }

    return trimmed as PlayerName
  },

  /**
   * 複製したプレイヤーの名前（R-14）。主プレイヤーの名前の末尾に `(n)` を付ける。
   * n は、`takenNames`（その端末のプレイヤー名）と重ならない2以上の最小の整数。
   * 長さが上限を超えるなら、主プレイヤーの名前の側を切り詰める。括弧は半角で、前に空白を入れない（Q-45）。
   */
  forDuplicate(primaryName: PlayerName, takenNames: Iterable<string>): PlayerName {
    const taken = new Set(takenNames)
    const base = graphemesOf(primaryName)

    for (let n = 2; ; n++) {
      const suffix = `(${n})`
      const candidate =
        base
          .slice(0, PlayerName.MAX_LENGTH - suffix.length)
          .join('')
          .trimEnd() + suffix
      if (!taken.has(candidate)) {
        return candidate as PlayerName
      }
    }
  },
}
