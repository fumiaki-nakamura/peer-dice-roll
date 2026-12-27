import { describe, expect, it } from 'vitest'
import { guest, hostDevice, primaryOf } from '../../../domain/room/__tests__/fixtures'
import { DiceOutcome } from '../../../domain/shared/DiceOutcome'
import { StateHash } from '../../../domain/shared/StateHash'
import { TestGuest, poolTrajectories, setupHost } from '../../host/__tests__/fixtures'
import type { EventMessage, Snapshot } from '../../protocol/messages'
import { RoomReplica } from '../RoomReplica'

const guestA = guest(0xa)

/** ゲストが参加し、ホストがロールまで進めたところの状態全体と、その後のイベントを返す。 */
async function hostWithRolls() {
  const ctx = setupHost()
  const messages: EventMessage[] = []
  ctx.host.subscribe({ events: (m) => messages.push(...m) })
  const hanako = new TestGuest(ctx.network)
  await hanako.join(guestA, 'はなこ')
  for (const trajectoryId of poolTrajectories(ctx, 3)) {
    hanako.transport.send('trajectoryAck', { hostSessionId: ctx.pool.hostSessionId, trajectoryId })
  }
  await ctx.network.flush()
  ctx.host.startGame()
  ctx.host.roll(primaryOf(ctx.room, hostDevice).playerId)
  const snapshot = await hanako.transport.request('fullResync', {
    reason: 'HASH_MISMATCH',
    hashes: ctx.host.hashes,
  })
  messages.length = 0

  return { ctx, snapshot, messages }
}

let renames = 0

/** ゲーム中にもできる操作で、イベントを1つ起こす。 */
function rename(ctx: Awaited<ReturnType<typeof hostWithRolls>>['ctx']): void {
  ctx.host.rename(primaryOf(ctx.room, hostDevice).playerId, `たろう${++renames}`)
}

describe('RoomReplica.applySnapshot', () => {
  it('全量で置き換え、ハッシュが一致すれば true', async () => {
    const { ctx, snapshot } = await hostWithRolls()
    const replica = new RoomReplica()

    expect(replica.applySnapshot(snapshot)).toBe(true)
    expect(replica.room).toEqual(ctx.host.roomState)
    expect(replica.history).toEqual(ctx.host.historyState)
    expect(replica.hostSessionId).toBe(ctx.pool.hostSessionId)
    expect(replica.historyCursor).toEqual({
      sequenceNo: 1,
      chainHash: ctx.host.historyState.records[0]!.chainHash,
    })
  })

  it('全量の履歴の連鎖ハッシュが計算し直した値と合わなければ false', async () => {
    const { snapshot } = await hostWithRolls()
    if (!snapshot.history.full) {
      throw new Error('全量のはず')
    }
    const [record] = snapshot.history.state.records
    const tampered: Snapshot = {
      ...snapshot,
      history: {
        full: true,
        state: {
          ...snapshot.history.state,
          records: [{ ...record!, outcome: DiceOutcome.of([6, 6]) }],
        },
      },
    }

    expect(new RoomReplica().applySnapshot(tampered)).toBe(false)
  })

  it('差分は手元の履歴に足す。手元がない・位置が合わなければ false', async () => {
    const { snapshot } = await hostWithRolls()
    if (!snapshot.history.full) {
      throw new Error('全量のはず')
    }
    const base = { ...snapshot.history.state, records: [], nextSequenceNo: 1 }
    const diff: Snapshot = {
      ...snapshot,
      history: { full: false, afterSequenceNo: 0, records: snapshot.history.state.records },
    }

    expect(new RoomReplica().applySnapshot(diff)).toBe(false)
    const withBase = new RoomReplica({ ...snapshot, history: base })
    expect(withBase.applySnapshot(diff)).toBe(true)
    expect(withBase.history).toEqual(snapshot.history.state)
    expect(
      new RoomReplica({ ...snapshot, history: base }).applySnapshot({
        ...diff,
        history: { ...diff.history, afterSequenceNo: 5 } as Snapshot['history'],
      }),
    ).toBe(false)
  })

  it('ハッシュがホストのものと違えば false（置き換えはする）', async () => {
    const { snapshot } = await hostWithRolls()
    const replica = new RoomReplica()

    expect(
      replica.applySnapshot({
        ...snapshot,
        hashes: { ...snapshot.hashes, stateHash: StateHash.of('0000000000000000') },
      }),
    ).toBe(false)
    expect(replica.room).toEqual(snapshot.room)
  })
})

describe('RoomReplica.applyEvent', () => {
  it('状態全体を受け取る前は、取りこぼし扱い', async () => {
    const { ctx, messages } = await hostWithRolls()
    rename(ctx)

    expect(new RoomReplica().applyEvent(messages[0]!)).toBe('gap')
  })

  it('次の version なら当てはめる。同じ・古いものは無視し、飛んでいれば取りこぼし', async () => {
    const { ctx, snapshot, messages } = await hostWithRolls()
    const replica = new RoomReplica()
    replica.applySnapshot(snapshot)
    rename(ctx)
    rename(ctx)
    const [first, second] = messages

    expect(replica.applyEvent(second!)).toBe('gap')
    expect(replica.applyEvent(first!)).toBe('applied')
    expect(replica.applyEvent(first!)).toBe('duplicate')
    expect(replica.applyEvent(second!)).toBe('applied')
    expect(replica.room).toEqual(ctx.host.roomState)
  })

  it('当てはめた後のハッシュが違えば mismatch', async () => {
    const { ctx, snapshot, messages } = await hostWithRolls()
    const replica = new RoomReplica()
    replica.applySnapshot(snapshot)
    rename(ctx)

    expect(
      replica.applyEvent({
        ...messages[0]!,
        hashes: { ...messages[0]!.hashes, historyHash: StateHash.of('0000000000000000') },
      }),
    ).toBe('mismatch')
  })

  it('状態全体を受け取る前は、ハッシュも位置もない', () => {
    const replica = new RoomReplica()

    expect(replica.hashes).toBeNull()
    expect(replica.version).toBeNull()
    expect(replica.historyCursor).toBeNull()
  })
})
