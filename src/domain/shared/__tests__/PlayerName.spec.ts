import { describe, expect, it } from 'vitest'
import { PlayerName } from '../PlayerName'
import { expectDomainError } from './expectDomainError'

describe('PlayerName.of（R-3）', () => {
  it('前後の空白を除く', () => {
    expect(PlayerName.of('  たろう ')).toBe('たろう')
  })

  it('1〜16文字を受け付ける。文字数は見た目の1文字（書記素）で数える', () => {
    expect(PlayerName.of('a')).toBe('a')
    expect(PlayerName.of('あ'.repeat(16))).toBe('あ'.repeat(16))
    // 家族の絵文字（結合した7コードポイント）は1文字
    expect(PlayerName.of('👨‍👩‍👧‍👦'.repeat(16))).toHaveLength('👨‍👩‍👧‍👦'.length * 16)
  })

  it.each(['', '   ', 'あ'.repeat(17), 'た\nろう', 'た\tろう'])(
    '空・長すぎる・制御文字を含む名前は拒否する: %j',
    (value) => {
      expectDomainError(() => PlayerName.of(value), 'INVALID_NAME')
    },
  )
})

describe('PlayerName.forDuplicate（R-14）', () => {
  const taro = PlayerName.of('たろう')

  it('主プレイヤーの名前の末尾に、空いている2以上の最小の番号を付ける', () => {
    expect(PlayerName.forDuplicate(taro, ['たろう'])).toBe('たろう(2)')
    expect(PlayerName.forDuplicate(taro, ['たろう', 'たろう(2)'])).toBe('たろう(3)')
    expect(PlayerName.forDuplicate(taro, ['たろう', 'たろう(3)'])).toBe('たろう(2)')
  })

  it('改名した名前と重なる番号は飛ばす', () => {
    expect(PlayerName.forDuplicate(taro, ['たろう', 'たろう(2)', 'じろう'])).toBe('たろう(3)')
  })

  it('長さが上限を超えるなら、主プレイヤーの名前の側を切り詰める', () => {
    const long = PlayerName.of('あ'.repeat(16))

    expect(PlayerName.forDuplicate(long, [long])).toBe(`${'あ'.repeat(13)}(2)`)
    expect(PlayerName.forDuplicate(long, [long, `${'あ'.repeat(13)}(2)`])).toBe(
      `${'あ'.repeat(13)}(3)`,
    )
  })

  it('切り詰めた結果、括弧の前に空白が残るなら除く', () => {
    const spaced = PlayerName.of(`${'a'.repeat(12)} bcd`)

    expect(PlayerName.forDuplicate(spaced, [spaced])).toBe(`${'a'.repeat(12)}(2)`)
  })

  it('絵文字を途中で切らない', () => {
    const emoji = PlayerName.of('👨‍👩‍👧‍👦'.repeat(16))

    expect(PlayerName.forDuplicate(emoji, [emoji])).toBe(`${'👨‍👩‍👧‍👦'.repeat(13)}(2)`)
  })
})
