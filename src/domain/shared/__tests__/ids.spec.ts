import { describe, expect, it } from 'vitest'
import { AnimationSeed } from '../AnimationSeed'
import { DeviceId } from '../DeviceId'
import { FormatVersion } from '../FormatVersion'
import { HostSessionId } from '../HostSessionId'
import { PlayerId } from '../PlayerId'
import { RoomId } from '../RoomId'
import { TrajectoryId } from '../TrajectoryId'
import { expectDomainError } from './expectDomainError'

describe.each([
  ['DeviceId', DeviceId.of],
  ['PlayerId', PlayerId.of],
  ['RoomId', RoomId.of],
] as const)('%s（UUID v4）', (_, of) => {
  it('UUID v4 を受け付け、小文字にそろえる', () => {
    expect(of('3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toBe('3f2504e0-4f89-41d3-9a0c-0305e82c3301')
  })

  it.each([
    '',
    'not-a-uuid',
    '3f2504e0-4f89-11d3-9a0c-0305e82c3301', // v1
    '3f2504e0-4f89-41d3-7a0c-0305e82c3301', // variant が違う
    '3f2504e04f8941d39a0c0305e82c3301', // ハイフンなし
  ])('UUID v4 でなければ拒否する: %s', (value) => {
    expectDomainError(() => of(value), 'INVALID_VALUE')
  })
})

describe('数値の ID', () => {
  it.each([
    ['TrajectoryId', TrajectoryId.of, 1, 0xffffffff, [0, 0x100000000, 1.5]],
    ['HostSessionId', HostSessionId.of, 0, 0xffffffff, [-1, 0x100000000, 1.5]],
    ['FormatVersion', FormatVersion.of, 1, 255, [0, 256, 1.5]],
    ['AnimationSeed', AnimationSeed.of, 1, 0xffffffff, [0, 0x100000000, 1.5]],
  ] as const)('%s は %d〜%d の整数', (_, of, min, max, invalids) => {
    expect(of(min)).toBe(min)
    expect(of(max)).toBe(max)
    for (const value of invalids) {
      expectDomainError(() => of(value), 'INVALID_VALUE')
    }
  })
})
