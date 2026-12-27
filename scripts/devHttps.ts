import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os'
import { join } from 'node:path'

/*
 * 開発サーバを LAN に HTTPS で出す（07 の 4.4。旧実装の src/plugins/vite/functions.ts と同じ考え方）。
 * スマホで確かめるとき、カメラ・クリップボード・スリープ抑止は安全なコンテキスト（HTTPS）でしか動かないため。
 *
 * - 証明書は mkcert で、localhost と LAN の IP アドレスに対して作る。IP アドレスごとに別のファイルにするので、
 *   IP アドレスが変わったら新しく作るだけで、前のファイルは消さない
 * - mkcert がない・作れないときは、HTTP のまま LAN に出す（スマホでは、HTTPS が要る機能だけ動かない）
 */

/** 開発サーバの設定のうち、ここで決めるもの（Vite の `server` の一部）。 */
export type DevServerOptions = {
  /** `true` なら LAN に出す（0.0.0.0）。 */
  readonly host: boolean
  readonly https?: { readonly cert: Buffer; readonly key: Buffer }
}

/** 外の世界とのやり取り（テストでは偽物に差し替える）。 */
export type DevHttpsDeps = {
  readonly interfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>
  readonly exists: (path: string) => boolean
  readonly makeDir: (path: string) => void
  readonly readFile: (path: string) => Buffer
  /** mkcert を引数付きで実行する。失敗したら投げる。 */
  readonly mkcert: (args: readonly string[]) => void
  readonly log: (message: string) => void
}

const nodeDeps: DevHttpsDeps = {
  interfaces: networkInterfaces,
  exists: existsSync,
  makeDir: (path) => mkdirSync(path, { recursive: true }),
  readFile: (path) => readFileSync(path),
  mkcert: (args) => {
    execFileSync('mkcert', args, { stdio: 'ignore' })
  },
  log: (message) => console.log(`[p2pdice] ${message}`),
}

/** 開発サーバの待ち受けと HTTPS の設定を決める。証明書がなければ mkcert で作る。 */
export function devServerOptions(
  params: { readonly certDir: string },
  deps: DevHttpsDeps = nodeDeps,
): DevServerOptions {
  const address = privateIpv4(deps.interfaces())
  if (address === null) {
    deps.log('LAN の IP アドレスが見つからないので、このマシンだけに HTTP で出す')
    return { host: false }
  }

  const cert = join(params.certDir, `${address}.pem`)
  const key = join(params.certDir, `${address}-key.pem`)
  if (!deps.exists(cert) || !deps.exists(key)) {
    try {
      deps.makeDir(params.certDir)
      deps.mkcert(['-cert-file', cert, '-key-file', key, 'localhost', '127.0.0.1', address])
    } catch (error) {
      deps.log(
        `mkcert で証明書を作れなかったので、HTTP で LAN に出す（スマホでは、カメラ・クリップボード・スリープ抑止が動かない）: ${String(error)}`,
      )
      return { host: true }
    }
  }

  deps.log(
    'HTTPS で LAN に出す。スマホでは mkcert のルート証明書（場所は `mkcert -CAROOT`）を信頼させてから開く',
  )

  return { host: true, https: { cert: deps.readFile(cert), key: deps.readFile(key) } }
}

/** LAN の IPv4 アドレス（10/8・172.16/12・192.168/16）。なければ `null`。 */
export function privateIpv4(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string | null {
  for (const infos of Object.values(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && !info.internal && isPrivate(info.address)) {
        return info.address
      }
    }
  }

  return null
}

function isPrivate(address: string): boolean {
  return (
    address.startsWith('10.') ||
    address.startsWith('192.168.') ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(address)
  )
}
