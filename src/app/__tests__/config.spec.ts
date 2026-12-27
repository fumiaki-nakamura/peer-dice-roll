import { describe, expect, it } from 'vitest'
import { loadConfig } from '../config'

const FALLBACK = 'http://localhost:5173/'

describe('loadConfig', () => {
  it('環境変数から読む', () => {
    expect(
      loadConfig(
        {
          VITE_STORAGE_PREFIX: 'p2pdice',
          VITE_PUBLIC_URL: 'https://example.github.io/peer-dice-roll/',
          VITE_TRAJECTORY_POOL_SIZE: '4',
          VITE_ROLL_START_DELAY_MS: '0',
        },
        FALLBACK,
      ),
    ).toEqual({
      storagePrefix: 'p2pdice',
      publicUrl: 'https://example.github.io/peer-dice-roll/',
      trajectoryPoolSize: 4,
      rollStartDelayMs: 0,
    })
  })

  it('省いたものは既定値。公開 URL は今のページの URL', () => {
    expect(loadConfig({ VITE_STORAGE_PREFIX: 'p2pdice' }, FALLBACK)).toEqual({
      storagePrefix: 'p2pdice',
      publicUrl: FALLBACK,
      trajectoryPoolSize: 3,
      rollStartDelayMs: 20,
    })
  })

  it('接頭辞は、開発サーバでは省けるが、それ以外では必須（07 の 4.2）', () => {
    expect(loadConfig({ DEV: true }, FALLBACK).storagePrefix).toBe('p2pdice-dev')
    expect(() => loadConfig({ DEV: false }, FALLBACK)).toThrow(/VITE_STORAGE_PREFIX/)
  })

  it.each<[string, Record<string, unknown>]>([
    ['接頭辞に使えない文字', { VITE_STORAGE_PREFIX: 'p2p dice' }],
    ['URL でない公開 URL', { VITE_STORAGE_PREFIX: 'p', VITE_PUBLIC_URL: 'not a url' }],
    ['プールの容量が2未満', { VITE_STORAGE_PREFIX: 'p', VITE_TRAJECTORY_POOL_SIZE: '1' }],
    ['待ち時間が整数でない', { VITE_STORAGE_PREFIX: 'p', VITE_ROLL_START_DELAY_MS: '1.5' }],
  ])('不正な値なら投げる: %s', (_, env) => {
    expect(() => loadConfig(env, FALLBACK)).toThrow()
  })
})
