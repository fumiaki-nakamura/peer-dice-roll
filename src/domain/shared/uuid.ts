import { DomainError } from './DomainError'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** 大文字は小文字にそろえて返す。UUID v4 の形でなければ `INVALID_VALUE` で拒否する。 */
export function requireUuidV4(name: string, value: string): string {
  const normalized = value.toLowerCase()
  if (!UUID_V4.test(normalized)) {
    throw new DomainError('INVALID_VALUE', `${name} は UUID v4 にする: ${value}`)
  }

  return normalized
}
