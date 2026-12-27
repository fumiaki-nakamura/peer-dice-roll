import { expect } from 'vitest'
import { DomainError, type DomainErrorCode } from '../DomainError'

/** `fn` が指定したコードの `DomainError` を投げることを確かめる。 */
export function expectDomainError(fn: () => unknown, code: DomainErrorCode): void {
  let thrown: unknown
  try {
    fn()
  } catch (error) {
    thrown = error
  }

  expect(thrown).toBeInstanceOf(DomainError)
  expect((thrown as DomainError).code).toBe(code)
}
