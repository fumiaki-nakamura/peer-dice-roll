import { describe, expect, it } from 'vitest'
import { type PackageFiles, collectLicenses, formatLicenses } from '../thirdPartyLicenses'

/** パスと中身の組でできた、偽のファイルの集まり。 */
function filesOf(entries: Record<string, string>): PackageFiles {
  const paths = new Map(Object.entries(entries))

  return {
    exists: (path) => paths.has(path),
    readText: (path) => {
      const text = paths.get(path)
      if (text === undefined) {
        throw new Error(`no file: ${path}`)
      }
      return text
    },
    list: (dir) =>
      [...paths.keys()]
        .filter((path) => path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/'))
        .map((path) => path.slice(dir.length + 1)),
    realpath: (path) => (path === '/app/node_modules/linked' ? '/linked' : path),
  }
}

const json = (value: unknown) => JSON.stringify(value)

describe('collectLicenses', () => {
  it('本番の依存をたどって、名前・版・ライセンス・本文を集める（同じ版は1回だけ）', () => {
    const files = filesOf({
      '/app/package.json': json({
        dependencies: { alpha: '^1', linked: 'file:../linked' },
        devDependencies: { dev: '1' },
      }),
      '/app/node_modules/alpha/package.json': json({
        name: 'alpha',
        version: '1.0.0',
        license: 'MIT',
        homepage: 'https://alpha.example',
        dependencies: { beta: '^2' },
      }),
      '/app/node_modules/alpha/LICENSE': 'MIT License alpha',
      '/app/node_modules/alpha/node_modules/beta/package.json': json({
        name: 'beta',
        version: '2.0.0',
        license: { type: 'ISC' },
        repository: { url: 'git+https://beta.example' },
      }),
      '/app/node_modules/beta/package.json': json({
        name: 'beta',
        version: '1.0.0',
        license: 'BSD-3-Clause',
      }),
      '/app/node_modules/dev/package.json': json({ name: 'dev', version: '9.9.9', license: 'MIT' }),
      // file: の依存はリンク先の実体から依存をたどる
      '/app/node_modules/linked/package.json': json({
        name: 'linked',
        version: '0.0.0',
        license: 'MIT',
        dependencies: { gamma: '^1' },
      }),
      '/linked/package.json': json({
        name: 'linked',
        version: '0.0.0',
        license: 'MIT',
        dependencies: { gamma: '^1' },
      }),
      '/linked/LICENSE.md': 'MIT License linked',
      '/linked/node_modules/gamma/package.json': json({
        name: 'gamma',
        version: '1.2.3',
        license: 'MIT',
      }),
    })

    const licenses = collectLicenses('/app', files)

    expect(
      licenses.map(({ name, version, license, direct }) => [name, version, license, direct]),
    ).toEqual([
      ['alpha', '1.0.0', 'MIT', true],
      ['beta', '2.0.0', 'ISC', false],
      ['gamma', '1.2.3', 'MIT', false],
      ['linked', '0.0.0', 'MIT', true],
    ])
    expect(licenses[0]!.text).toBe('MIT License alpha')
    expect(licenses[0]!.homepage).toBe('https://alpha.example')
    expect(licenses[1]!.homepage).toBe('git+https://beta.example')
    expect(licenses[1]!.text).toBeNull()
    expect(licenses[3]!.text).toBe('MIT License linked')
    // 開発用の依存は含めない
    expect(licenses.some(({ name }) => name === 'dev')).toBe(false)
  })

  it('本文の一覧の形にする（本文がなければ、ライセンスの名前だけ書く）', () => {
    const text = formatLicenses([
      {
        name: 'alpha',
        version: '1.0.0',
        license: 'MIT',
        homepage: 'https://alpha.example',
        direct: true,
        text: 'MIT License alpha\n',
      },
      { name: 'beta', version: '2.0.0', license: 'ISC', homepage: null, direct: false, text: null },
    ])

    expect(text).toContain('alpha 1.0.0 (MIT)\nhttps://alpha.example\n')
    expect(text).toContain('MIT License alpha')
    expect(text).toContain('beta 2.0.0 (ISC)\n')
    expect(text).toContain('(No license file found. License: ISC)')
  })
})
