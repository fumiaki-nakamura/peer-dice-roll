import { describe, expect, it } from 'vitest'
import { DiceCount } from '../../shared/DiceCount'
import { DiceOutcome } from '../../shared/DiceOutcome'
import { PlayerName } from '../../shared/PlayerName'
import { RoomId } from '../../shared/RoomId'
import { StateHash } from '../../shared/StateHash'
import { TrajectoryId } from '../../shared/TrajectoryId'
import { expectDomainError } from '../../shared/__tests__/expectDomainError'
import { type HistoryEvent, type HistoryState, RollHistory } from '../RollHistory'
import { type RollDraft, type RollRecord, canonicalRollRecord } from '../RollRecord'
import { hanakoId, rollDraft, rollId, roomId, taroId } from './fixtures'

/** ホストの流れで1件追記する（記録を作り、`DiceRolled` を当てはめる）。 */
function rolled(
  state: HistoryState,
  draft: RollDraft,
): { state: HistoryState; event: HistoryEvent } {
  const event: HistoryEvent = { type: 'DiceRolled', record: RollHistory.createRecord(state, draft) }

  return { state: RollHistory.apply(state, event), event }
}

/** 下書きを順に追記した履歴と、配ったイベント。 */
function historyOf(drafts: readonly RollDraft[]): { state: HistoryState; events: HistoryEvent[] } {
  let state = RollHistory.empty(roomId)
  const events: HistoryEvent[] = []
  for (const draft of drafts) {
    const result = rolled(state, draft)
    state = result.state
    events.push(result.event)
  }

  return { state, events }
}

const drafts = (count: number) =>
  Array.from({ length: count }, (_, i) => rollDraft({ rollId: rollId(i + 1) }))

describe('RollHistory.empty', () => {
  it('記録がなく、通し番号は1から。ハッシュの初期値はルームごとに違う', () => {
    const state = RollHistory.empty(roomId)
    const other = RollHistory.empty(RoomId.of('0000000f-0000-4000-8000-000000000002'))

    expect(state.records).toEqual([])
    expect(state.nextSequenceNo).toBe(1)
    expect(RollHistory.headHash(state)).toBe(state.baseHash)
    expect(state.baseHash).not.toBe(other.baseHash)
  })
})

describe('記録の追記（DiceRolled）', () => {
  it('通し番号を1から順に振り、最新の記録の連鎖ハッシュが履歴のハッシュになる（H-2, H-6）', () => {
    const { state } = historyOf(drafts(3))

    expect(state.records.map((record) => record.sequenceNo)).toEqual([1, 2, 3])
    expect(state.nextSequenceNo).toBe(4)
    expect(RollHistory.headHash(state)).toBe(state.records[2]!.chainHash)
  })

  it('createRecord は履歴を変えない', () => {
    const state = RollHistory.empty(roomId)
    const record = RollHistory.createRecord(state, rollDraft())

    expect(record).toMatchObject({ sequenceNo: 1, rollId: rollId(1) })
    expect(record.chainHash).toBe(StateHash.ofText(state.baseHash + canonicalRollRecord(record)))
    expect(state.records).toEqual([])
  })

  it('振った時刻は整数のミリ秒', () => {
    expectDomainError(
      () => RollHistory.createRecord(RollHistory.empty(roomId), rollDraft({ rolledAt: 1.5 })),
      'INVALID_VALUE',
    )
  })

  it('複製に同じイベントを当てはめると、ホストと同じ履歴になる', () => {
    const host = historyOf(drafts(5))
    const replica = host.events.reduce(RollHistory.apply, RollHistory.empty(roomId))

    expect(replica).toEqual(host.state)
  })

  it('連鎖ハッシュは届いた値を使わず計算し直すので、手元の履歴がずれていればハッシュが食い違う（H-7）', () => {
    const host = historyOf(drafts(3))
    // 2件目だけ出目の違う履歴を持っている複製
    const diverged = historyOf([
      drafts(1)[0]!,
      rollDraft({ rollId: rollId(2), outcome: DiceOutcome.of([6, 6]) }),
    ])

    const replica = RollHistory.apply(diverged.state, host.events[2]!)

    expect(RollHistory.headHash(replica)).not.toBe(RollHistory.headHash(host.state))
  })

  it.each<[string, Partial<RollDraft>]>([
    ['ロール ID', { rollId: rollId(99) }],
    ['時刻', { rolledAt: 1_700_000_000_001 }],
    ['プレイヤー', { playerId: hanakoId }],
    ['プレイヤー名', { playerName: PlayerName.of('じろう') }],
    ['振った人', { rolledBy: hanakoId }],
    ['振った人の名前', { rolledByName: PlayerName.of('じろう') }],
    ['ラウンド', { round: null }],
    ['置き換えた記録', { replaces: rollId(99) }],
    ['出目', { outcome: DiceOutcome.of([4, 3]) }],
    ['出目方式', { methodKind: 'bag' }],
    ['軌跡', { trajectory: { ...rollDraft().trajectory, trajectoryId: TrajectoryId.of(2) } }],
  ])('%s が違えば連鎖ハッシュも違う', (_, overrides) => {
    const state = RollHistory.empty(roomId)

    expect(RollHistory.createRecord(state, rollDraft(overrides)).chainHash).not.toBe(
      RollHistory.createRecord(state, rollDraft()).chainHash,
    )
  })
})

describe('RollHistory.isConsistent', () => {
  it('当てはめて作った履歴は一致する。記録の中身や連鎖ハッシュを書き換えると一致しない', () => {
    const { state } = historyOf(drafts(3))
    const [first, second, third] = state.records

    expect(RollHistory.isConsistent(state)).toBe(true)
    expect(RollHistory.isConsistent(RollHistory.empty(roomId))).toBe(true)
    expect(
      RollHistory.isConsistent({
        ...state,
        records: [first!, { ...second!, outcome: DiceOutcome.of([6, 6]) }, third!],
      }),
    ).toBe(false)
    expect(
      RollHistory.isConsistent({
        ...state,
        records: [first!, second!, { ...third!, chainHash: first!.chainHash }],
      }),
    ).toBe(false)
  })
})

describe('件数の上限（H-4）', () => {
  it('1,000件を超えたら古いものから消し、消した最後の記録の連鎖ハッシュを baseHash に残す', () => {
    const { state: full } = historyOf(drafts(RollHistory.MAX_RECORDS))
    const first = full.records[0]!

    const { state } = rolled(full, rollDraft({ rollId: rollId(5000) }))

    expect(state.records).toHaveLength(1000)
    expect(state.records[0]!.sequenceNo).toBe(2)
    expect(state.baseHash).toBe(first.chainHash)
    expect(state.nextSequenceNo).toBe(1002)

    // 残っている記録と baseHash から、履歴のハッシュを計算し直せる（H-6）
    const recomputed = state.records.reduce<StateHash>(
      (previous, record) => StateHash.ofText(previous + canonicalRollRecord(record)),
      state.baseHash,
    )
    expect(recomputed).toBe(RollHistory.headHash(state))
  })
})

describe('履歴のリセット（HistoryReset）', () => {
  it('記録を消し、通し番号を1に戻し、連鎖をリセット回数から決まる初期値からやり直す（H-2, H-6）', () => {
    const { state: before } = historyOf(drafts(3))
    const reset = RollHistory.apply(before, { type: 'HistoryReset', resetBy: taroId })

    expect(reset.records).toEqual([])
    expect(reset.nextSequenceNo).toBe(1)
    expect(reset.resetCount).toBe(1)
    expect(reset.baseHash).not.toBe(RollHistory.empty(roomId).baseHash)

    const again = RollHistory.apply(reset, { type: 'HistoryReset', resetBy: taroId })
    expect(again.baseHash).not.toBe(reset.baseHash)
  })
})

describe('出目の統計（H-5, H-8）', () => {
  const two = DiceCount.of(2)

  function statsOf(records: readonly RollDraft[]) {
    return RollHistory.stats(historyOf(records).state, two)
  }

  it('合計値ごとと目ごとに数える。出うる値はすべて含める', () => {
    const stats = statsOf([
      rollDraft({ rollId: rollId(1), outcome: DiceOutcome.of([3, 4]) }),
      rollDraft({ rollId: rollId(2), outcome: DiceOutcome.of([1, 6]) }),
      rollDraft({ rollId: rollId(3), outcome: DiceOutcome.of([6, 6]) }),
    ])

    expect(stats.totalRolls).toBe(3)
    expect([...stats.countBySum.keys()]).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(stats.countBySum.get(7)).toBe(2)
    expect(stats.countBySum.get(12)).toBe(1)
    expect(stats.countBySum.get(2)).toBe(0)
    expect([...stats.countByFace.entries()]).toEqual([
      [1, 1],
      [2, 0],
      [3, 1],
      [4, 1],
      [5, 0],
      [6, 3],
    ])
  })

  it('期待値は、サイコロの確率に数えた回数を掛けたもの', () => {
    const stats = statsOf(
      [1, 2, 3].map((id) => rollDraft({ rollId: rollId(id), outcome: DiceOutcome.of([3, 4]) })),
    )

    // 2個なら、合計7は 6/36、合計2と12は 1/36
    expect([...stats.expectedBySum.keys()]).toEqual([...stats.countBySum.keys()])
    expect(stats.expectedBySum.get(7)).toBeCloseTo(3 / 6)
    expect(stats.expectedBySum.get(2)).toBeCloseTo(3 / 36)
    expect(stats.expectedBySum.get(12)).toBeCloseTo(3 / 36)
    // 目ごとは、全ダイス6個の目が6等分される
    expect([...stats.expectedByFace.values()]).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('指定したダイス数の記録だけを数える', () => {
    const stats = statsOf([
      rollDraft({ rollId: rollId(1), outcome: DiceOutcome.of([3, 4]) }),
      rollDraft({ rollId: rollId(2), outcome: DiceOutcome.of([1, 2, 3]) }),
    ])

    expect(stats.totalRolls).toBe(1)
  })

  it('振り直し前の記録は数えない。追加で振った記録は数える', () => {
    const { state } = historyOf([
      rollDraft({ rollId: rollId(1), outcome: DiceOutcome.of([1, 1]) }),
      rollDraft({ rollId: rollId(2), outcome: DiceOutcome.of([3, 4]), replaces: rollId(1) }),
      rollDraft({ rollId: rollId(3), outcome: DiceOutcome.of([5, 5]) }),
    ])

    expect([...RollHistory.replacedRollIds(state)]).toEqual([rollId(1)])
    const stats = RollHistory.stats(state, two)
    expect(stats.totalRolls).toBe(2)
    expect(stats.countBySum.get(2)).toBe(0)
  })
})

describe('RollHistory.displayName（H-9）', () => {
  it('ルームにいるプレイヤーは今の名前、いなくなったプレイヤーは記録に残した名前', () => {
    const record: RollRecord = RollHistory.createRecord(RollHistory.empty(roomId), rollDraft())
    const current = new Map([[taroId, PlayerName.of('たろう（改名）')]])

    expect(RollHistory.displayName(record.playerId, record.playerName, current)).toBe(
      'たろう（改名）',
    )
    expect(RollHistory.displayName(record.playerId, record.playerName, new Map())).toBe('たろう')
  })
})

describe('RollHistory.isHistoryEvent', () => {
  it('DiceRolled と HistoryReset だけ', () => {
    expect(RollHistory.isHistoryEvent({ type: 'DiceRolled' })).toBe(true)
    expect(RollHistory.isHistoryEvent({ type: 'HistoryReset' })).toBe(true)
    expect(RollHistory.isHistoryEvent({ type: 'TurnPassed' })).toBe(false)
  })
})
