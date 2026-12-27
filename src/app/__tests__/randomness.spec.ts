import { describe, expect, it } from 'vitest'
import { Invitation } from '../../application/invitation'
import { DeviceId } from '../../domain/shared/DeviceId'
import { browserRandomness } from '../randomness'

describe('browserRandomness', () => {
  it('UUID v4 を作る（ドメインの UUID の確かめを通る）。毎回違う', () => {
    const ids = Array.from({ length: 100 }, () => browserRandomness.uuid())

    for (const id of ids) {
      expect(DeviceId.of(id)).toBe(id)
    }
    expect(new Set(ids).size).toBe(100)
  })

  it('招待トークンは22文字で、招待リンクに使える文字だけ', () => {
    const token = browserRandomness.token()

    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(
      Invitation.fromUrl(
        Invitation.toUrl('https://example.com/', { hostPeerId: 'p2pdice-1', inviteToken: token }),
      )?.inviteToken,
    ).toBe(token)
  })

  it('32bit 符号なし整数', () => {
    const value = browserRandomness.uint32()

    expect(Number.isInteger(value) && value >= 0 && value <= 0xffffffff).toBe(true)
  })
})
