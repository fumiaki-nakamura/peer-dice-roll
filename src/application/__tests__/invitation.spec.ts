import { describe, expect, it } from 'vitest'
import { Invitation } from '../invitation'

const invitation = { hostPeerId: 'p2pdice-0123abcd', inviteToken: 'Tok_en-42' }

describe('Invitation', () => {
  it('公開 URL に招待のパラメータを付け、読み戻せる', () => {
    const url = Invitation.toUrl('https://example.github.io/peer-dice-roll/', invitation)

    expect(url).toBe('https://example.github.io/peer-dice-roll/?h=p2pdice-0123abcd&t=Tok_en-42')
    expect(Invitation.fromUrl(url)).toEqual(invitation)
  })

  it('公開 URL のほかのパラメータは残す', () => {
    const url = Invitation.toUrl('https://example.github.io/app/?lang=ja#top', invitation)

    expect(new URL(url).searchParams.get('lang')).toBe('ja')
    expect(Invitation.fromUrl(url)).toEqual(invitation)
  })

  it.each([
    'https://example.github.io/app/',
    'https://example.github.io/app/?h=p2pdice-1',
    'https://example.github.io/app/?h=p2p%20dice&t=token',
    `https://example.github.io/app/?h=${'a'.repeat(129)}&t=token`,
    'not a url',
  ])('招待のパラメータがない・不正なら null: %s', (url) => {
    expect(Invitation.fromUrl(url)).toBeNull()
  })

  it('読み込んだ後は、招待のパラメータだけを消せる', () => {
    expect(
      Invitation.withoutInvitation('https://example.github.io/app/?lang=ja&h=p2pdice-1&t=tok#top'),
    ).toBe('https://example.github.io/app/?lang=ja#top')
  })
})
