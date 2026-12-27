import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

/*
 * 使っているライブラリのライセンス（UC-24 のクレジット）。
 * 本番の依存（`dependencies`）をたどり、各パッケージの名前・版・ライセンス・ライセンスの本文を集める。
 * MIT などは、配るものにライセンスの本文を含める必要があるので、ビルドで `third-party-licenses.txt` に書き出す。
 * 実際にバンドルに入らない依存（コマンドラインの道具など）も含むが、多く書く分には差し支えない。
 */

export type PackageLicense = {
  readonly name: string
  readonly version: string
  readonly license: string
  readonly homepage: string | null
  /** アプリが直接使っている（`package.json` の `dependencies` にある）か。 */
  readonly direct: boolean
  /** ライセンスの本文。ファイルが見つからなければ `null`。 */
  readonly text: string | null
}

/** ファイルの読み書き（テストでは偽物に差し替える）。 */
export type PackageFiles = {
  readonly exists: (path: string) => boolean
  readonly readText: (path: string) => string
  readonly list: (dir: string) => readonly string[]
  /** シンボリックリンク（`file:` の依存）をたどった実際の場所。 */
  readonly realpath: (path: string) => string
}

const nodeFiles: PackageFiles = {
  exists: existsSync,
  readText: (path) => readFileSync(path, 'utf8'),
  list: (dir) => readdirSync(dir),
  realpath: realpathSync,
}

type PackageJson = {
  readonly name?: string
  readonly version?: string
  readonly license?: string | { readonly type?: string }
  readonly homepage?: string
  readonly repository?: string | { readonly url?: string }
  readonly dependencies?: Readonly<Record<string, string>>
}

/** `root` のアプリの本番の依存を、たどれるだけたどって集める（名前と版の順）。 */
export function collectLicenses(root: string, files: PackageFiles = nodeFiles): PackageLicense[] {
  const app = readPackage(files, root)
  const direct = new Set(Object.keys(app.dependencies ?? {}))
  const found = new Map<string, PackageLicense>()

  const visit = (name: string, fromDir: string): void => {
    const dir = resolvePackageDir(files, name, fromDir)
    if (dir === null) {
      return
    }
    const pkg = readPackage(files, dir)
    const key = `${name}@${pkg.version ?? ''}`
    if (found.has(key)) {
      return
    }
    found.set(key, {
      name,
      version: pkg.version ?? '',
      license: licenseOf(pkg),
      homepage: homepageOf(pkg),
      direct: direct.has(name),
      text: licenseText(files, dir),
    })
    for (const dependency of Object.keys(pkg.dependencies ?? {})) {
      visit(dependency, dir)
    }
  }
  for (const name of direct) {
    visit(name, root)
  }

  return [...found.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  )
}

/** `third-party-licenses.txt` の中身。 */
export function formatLicenses(licenses: readonly PackageLicense[]): string {
  const rule = '='.repeat(72)
  const sections = licenses.map((item) =>
    [
      rule,
      `${item.name} ${item.version} (${item.license})`,
      ...(item.homepage === null ? [] : [item.homepage]),
      '-'.repeat(72),
      item.text?.trim() ?? `(No license file found. License: ${item.license})`,
    ].join('\n'),
  )

  return [
    'Third-party software used in P2P Dice, and their licenses (collected automatically at build time).',
    '',
    ...sections,
    '',
  ].join('\n')
}

/** 画面に渡すもの（直接使っているものだけ。本文を含めず、名前・版・ライセンスだけ）。 */
export const THIRD_PARTY_MODULE = 'virtual:third-party-licenses'
export const THIRD_PARTY_FILE = 'third-party-licenses.txt'

/**
 * Vite のプラグイン。画面には `virtual:third-party-licenses` で一覧を渡し、ビルドでは本文を
 * `third-party-licenses.txt` に書き出す。
 */
export function thirdPartyLicenses(root: string): Plugin {
  const resolvedId = `\0${THIRD_PARTY_MODULE}`
  let licenses: PackageLicense[] | null = null
  const load = () => (licenses ??= collectLicenses(root))

  return {
    name: 'p2pdice:third-party-licenses',
    resolveId(id) {
      return id === THIRD_PARTY_MODULE ? resolvedId : null
    },
    load(id) {
      if (id !== resolvedId) {
        return null
      }
      // 画面に並べるのは直接使っているものだけなので、それだけを渡す（最初に読むファイルを小さくする）
      const summary = load()
        .filter((item) => item.direct)
        .map(({ name, version, license, homepage, direct }) => ({
          name,
          version,
          license,
          homepage,
          direct,
        }))

      return `export default ${JSON.stringify(summary)}`
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: THIRD_PARTY_FILE, source: formatLicenses(load()) })
    },
  }
}

function readPackage(files: PackageFiles, dir: string): PackageJson {
  return JSON.parse(files.readText(join(dir, 'package.json'))) as PackageJson
}

/** Node の解決のしかたで、`fromDir` から上へ `node_modules/<name>` を探す。 */
function resolvePackageDir(files: PackageFiles, name: string, fromDir: string): string | null {
  let dir = fromDir
  for (;;) {
    const candidate = join(dir, 'node_modules', name)
    if (files.exists(join(candidate, 'package.json'))) {
      return files.realpath(candidate)
    }
    const parent = dirname(dir)
    if (parent === dir) {
      return null
    }
    dir = parent
  }
}

function licenseOf(pkg: PackageJson): string {
  const { license } = pkg
  if (typeof license === 'string') {
    return license
  }

  return license?.type ?? 'UNKNOWN'
}

function homepageOf(pkg: PackageJson): string | null {
  if (pkg.homepage !== undefined) {
    return pkg.homepage
  }
  const { repository } = pkg
  const url = typeof repository === 'string' ? repository : repository?.url

  return url ?? null
}

function licenseText(files: PackageFiles, dir: string): string | null {
  const file = files.list(dir).find((entry) => /^(licen[cs]e|copying)(\.|$)/i.test(entry))

  return file === undefined ? null : files.readText(join(dir, file))
}
