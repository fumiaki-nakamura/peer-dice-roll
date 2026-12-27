import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it } from 'vitest'
import { RollId } from '../../../domain/shared/RollId'
import { IndexedDbTrajectoryArchive } from '../IndexedDbTrajectoryArchive'

const FIRST = RollId.of('00000000-0000-4000-8000-000000000001')
const SECOND = RollId.of('00000000-0000-4000-8000-000000000002')

const opened: IndexedDbTrajectoryArchive[] = []

afterEach(async () => {
  await Promise.all(opened.splice(0).map((archive) => archive.close()))
})

function archiveOf(
  factory: IDBFactory | undefined,
  name = 'p2pdice-trajectories',
  diagnostics: string[] = [],
) {
  const archive = new IndexedDbTrajectoryArchive({
    indexedDB: factory,
    name,
    diagnostic: (message) => diagnostics.push(message),
  })
  opened.push(archive)

  return archive
}

function bytes(...values: number[]): ArrayBuffer {
  return Uint8Array.from(values).buffer
}

describe('IndexedDbTrajectoryArchive', () => {
  it('rollId で保存・読み込み・一覧・全消去ができる', async () => {
    const archive = archiveOf(new IDBFactory())

    expect(await archive.save(FIRST, bytes(1, 2, 3))).toBe(true)
    expect(await archive.save(SECOND, bytes(4))).toBe(true)

    expect([...new Uint8Array((await archive.load(FIRST))!)]).toEqual([1, 2, 3])
    expect((await archive.list()).sort()).toEqual([FIRST, SECOND])
    expect(await archive.load(RollId.of('00000000-0000-4000-8000-000000000009'))).toBeNull()

    await archive.clear()
    expect(await archive.list()).toEqual([])
    expect(await archive.load(FIRST)).toBeNull()
  })

  it('保存したものは複製で、元のバイナリを持ち続けない（A-1）', async () => {
    const archive = archiveOf(new IDBFactory())
    const payload = bytes(1, 2, 3)

    await archive.save(FIRST, payload)
    new Uint8Array(payload).fill(9)

    expect([...new Uint8Array((await archive.load(FIRST))!)]).toEqual([1, 2, 3])
  })

  it('開き直しても（リロードしても）残っている。接頭辞の違う DB とは混ざらない', async () => {
    const factory = new IDBFactory()
    await archiveOf(factory).save(FIRST, bytes(1))

    expect(await archiveOf(factory).list()).toEqual([FIRST])
    expect(await archiveOf(factory, 'other-trajectories').list()).toEqual([])
    expect((await factory.databases()).map((database) => database.name).sort()).toEqual([
      'other-trajectories',
      'p2pdice-trajectories',
    ])
  })

  it('IndexedDB がなければ、保存できず・ないものとして扱う（エラーにしない）', async () => {
    const diagnostics: string[] = []
    const archive = archiveOf(undefined, 'p2pdice-trajectories', diagnostics)

    expect(await archive.save(FIRST, bytes(1))).toBe(false)
    expect(await archive.load(FIRST)).toBeNull()
    expect(await archive.list()).toEqual([])
    await archive.clear()
    expect(diagnostics).toEqual([expect.stringContaining('IndexedDB がない')])
  })

  it('開けなければ（プライベートブラウズなど）、保存できないものとして扱う', async () => {
    const factory = new IDBFactory()
    factory.open = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    const diagnostics: string[] = []
    const archive = archiveOf(factory, 'p2pdice-trajectories', diagnostics)

    expect(await archive.save(FIRST, bytes(1))).toBe(false)
    expect(diagnostics).toEqual([expect.stringContaining('SecurityError')])
  })

  it('保存に失敗したら false を返し、ほかの記録は残る', async () => {
    const diagnostics: string[] = []
    const archive = archiveOf(new IDBFactory(), 'p2pdice-trajectories', diagnostics)
    await archive.save(FIRST, bytes(1))

    // 複製できない値で、書き込みを失敗させる
    const uncloneable = (() => {}) as unknown as ArrayBuffer
    expect(await archive.save(SECOND, uncloneable)).toBe(false)

    expect(await archive.list()).toEqual([FIRST])
    expect(diagnostics).toHaveLength(1)
  })

  it('ほかのタブが新しい版で開こうとしたら閉じ、次に使うときに開き直す', async () => {
    const factory = new IDBFactory()
    const archive = archiveOf(factory)
    await archive.save(FIRST, bytes(1))

    await new Promise<void>((resolve, reject) => {
      const upgrade = factory.open('p2pdice-trajectories', 2)
      upgrade.onsuccess = () => {
        upgrade.result.close()
        resolve()
      }
      upgrade.onerror = () => reject(upgrade.error)
    })

    // 版2の DB は版1では開けないので、保存できない（エラーにはしない）
    expect(await archive.save(SECOND, bytes(2))).toBe(false)
  })
})
