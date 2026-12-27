import { describe, expect, it } from 'vitest'
import { RollId } from '../../../domain/shared/RollId'
import { InMemoryTrajectoryArchive } from '../InMemoryTrajectoryArchive'

const rollId = (n: number) =>
  RollId.of(`00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`)

describe('InMemoryTrajectoryArchive', () => {
  it('保存・取得・一覧・全消去', async () => {
    const archive = new InMemoryTrajectoryArchive()
    const payload = new ArrayBuffer(8)

    expect(await archive.save(rollId(1), payload)).toBe(true)
    expect(await archive.load(rollId(1))).toBe(payload)
    expect(await archive.load(rollId(2))).toBeNull()
    expect(await archive.list()).toEqual([rollId(1)])

    await archive.clear()
    expect(await archive.list()).toEqual([])
  })

  it('上限を超えたら、古いものから消す', async () => {
    const archive = new InMemoryTrajectoryArchive({ maxEntries: 2 })
    for (const n of [1, 2, 3]) {
      await archive.save(rollId(n), new ArrayBuffer(1))
    }

    expect(await archive.list()).toEqual([rollId(2), rollId(3)])
  })
})
