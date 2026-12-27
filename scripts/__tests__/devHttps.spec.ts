import type { NetworkInterfaceInfo } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { type DevHttpsDeps, devServerOptions, privateIpv4 } from '../devHttps'

const CERT_DIR = 'node_modules/.tmp/dev-https'

function info(
  address: string,
  overrides: Partial<NetworkInterfaceInfo> = {},
): NetworkInterfaceInfo {
  return {
    address,
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal: false,
    cidr: null,
    ...overrides,
  } as NetworkInterfaceInfo
}

function setup(
  params: { address?: string | null; existing?: string[]; mkcertFails?: boolean } = {},
) {
  const files = new Set(params.existing ?? [])
  const logs: string[] = []
  const address = params.address === undefined ? '192.168.1.20' : params.address
  const deps: DevHttpsDeps = {
    interfaces: () => ({ en0: address === null ? [] : [info(address)] }),
    exists: (path) => files.has(path),
    makeDir: vi.fn(),
    readFile: (path) => Buffer.from(path),
    mkcert: vi.fn((args: readonly string[]) => {
      if (params.mkcertFails === true) {
        throw new Error('mkcert: command not found')
      }
      files.add(args[1]!)
      files.add(args[3]!)
    }),
    log: (message) => logs.push(message),
  }

  return { deps, logs }
}

describe('devServerOptions', () => {
  it('証明書がなければ、localhost と LAN の IP アドレスに対して mkcert で作り、HTTPS で LAN に出す', () => {
    const { deps } = setup()

    const options = devServerOptions({ certDir: CERT_DIR }, deps)

    const cert = join(CERT_DIR, '192.168.1.20.pem')
    const key = join(CERT_DIR, '192.168.1.20-key.pem')
    expect(deps.mkcert).toHaveBeenCalledWith([
      '-cert-file',
      cert,
      '-key-file',
      key,
      'localhost',
      '127.0.0.1',
      '192.168.1.20',
    ])
    expect(options).toEqual({
      host: true,
      https: { cert: Buffer.from(cert), key: Buffer.from(key) },
    })
  })

  it('その IP アドレスの証明書があれば、作り直さずに使う（ほかの IP アドレスのものは消さない）', () => {
    const { deps } = setup({
      existing: [join(CERT_DIR, '192.168.1.20.pem'), join(CERT_DIR, '192.168.1.20-key.pem')],
    })

    expect(devServerOptions({ certDir: CERT_DIR }, deps).https).toBeDefined()
    expect(deps.mkcert).not.toHaveBeenCalled()
  })

  it('mkcert で作れなければ、HTTP で LAN に出し、理由を出す', () => {
    const { deps, logs } = setup({ mkcertFails: true })

    expect(devServerOptions({ certDir: CERT_DIR }, deps)).toEqual({ host: true })
    expect(logs).toEqual([expect.stringContaining('mkcert: command not found')])
  })

  it('LAN の IP アドレスがなければ、このマシンだけに HTTP で出す', () => {
    const { deps } = setup({ address: null })

    expect(devServerOptions({ certDir: CERT_DIR }, deps)).toEqual({ host: false })
    expect(deps.mkcert).not.toHaveBeenCalled()
  })
})

describe('privateIpv4', () => {
  it('LAN の IPv4 アドレス（10/8・172.16/12・192.168/16）を選ぶ', () => {
    expect(privateIpv4({ en0: [info('10.0.0.5')] })).toBe('10.0.0.5')
    expect(privateIpv4({ en0: [info('172.20.1.2')] })).toBe('172.20.1.2')
    expect(
      privateIpv4({
        lo0: [info('127.0.0.1', { internal: true })],
        utun: [info('172.32.0.1'), info('fe80::1', { family: 'IPv6' })],
        en0: [info('192.168.11.3')],
      }),
    ).toBe('192.168.11.3')
    expect(privateIpv4({ en0: [info('203.0.113.1')] })).toBeNull()
  })
})
