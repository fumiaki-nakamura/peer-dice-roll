import { requireIntegerInRange } from '../shared/assert'
import type { DiceCount } from '../shared/DiceCount'
import { DieFace } from '../shared/DieFace'
import type { PlayerId } from '../shared/PlayerId'
import type { PlayerName } from '../shared/PlayerName'
import type { RollId } from '../shared/RollId'
import type { RoomId } from '../shared/RoomId'
import { StateHash } from '../shared/StateHash'
import { type RollDraft, type RollRecord, canonicalRollRecord } from './RollRecord'

/**
 * ロール履歴を変えるイベント。ルームのイベントの列に載せて配り、ルームの `version` を共有する
 * （取りこぼしの検出を1本の番号で行うため）。
 */
export type HistoryEvent =
  /** ダイスが振られた。結果はこの時点で確定している。 */
  | { readonly type: 'DiceRolled'; readonly record: RollRecord }
  /** ホストが履歴を消した（H-3）。 */
  | { readonly type: 'HistoryReset'; readonly resetBy: PlayerId }

/**
 * ロール履歴の状態。ホストが持ち、ゲストには複製を配る。
 * ルームと同じく素のデータで、変えるのは `RollHistory.apply` だけ。
 */
export type HistoryState = {
  readonly roomId: RoomId
  /** 連鎖ハッシュの初期値を決めるのに使う（H-6）。 */
  readonly resetCount: number
  /** 古い順。最大 `RollHistory.MAX_RECORDS` 件（H-4）。 */
  readonly records: readonly RollRecord[]
  readonly nextSequenceNo: number
  /** 残っている最も古い記録の直前の連鎖ハッシュ（H-6）。 */
  readonly baseHash: StateHash
}

/** 出目の統計（UC-11）。現在のダイス数の記録だけを数え、振り直し前の記録は数えない（H-5, H-8）。 */
export type OutcomeStats = {
  readonly diceCount: DiceCount
  readonly totalRolls: number
  /** 合計値ごとの出現回数。出うる合計値（ダイス数〜6×ダイス数）はすべて含める（0回も）。 */
  readonly countBySum: ReadonlyMap<number, number>
  /** 目ごとの出現回数。全ダイスの目を数える。1〜6 をすべて含める。 */
  readonly countByFace: ReadonlyMap<DieFace, number>
  /** 合計値ごとの出現回数の期待値。`totalRolls` 回振ったときに、平均で出る回数。 */
  readonly expectedBySum: ReadonlyMap<number, number>
  /** 目ごとの出現回数の期待値。どの目も同じ。 */
  readonly expectedByFace: ReadonlyMap<DieFace, number>
}

const MAX_RECORDS = 1000

/**
 * 合計値ごとの確率。どの目も 1/6 で出るサイコロを、1個ずつ足し合わせて求める。
 * バッグも組み合わせを同じ数ずつ入れるので、期待値は同じになる。
 */
function sumProbabilities(diceCount: DiceCount): Map<number, number> {
  let probabilities = new Map([[0, 1]])
  for (let die = 0; die < diceCount; die++) {
    const next = new Map<number, number>()
    for (const [sum, probability] of probabilities) {
      for (const face of DieFace.ALL) {
        next.set(sum + face, (next.get(sum + face) ?? 0) + probability / DieFace.ALL.length)
      }
    }
    probabilities = next
  }

  return probabilities
}

function initialHash(roomId: RoomId, resetCount: number): StateHash {
  return StateHash.ofText(`peer-dice-roll/history/${roomId}/${resetCount}`)
}

function chainHash(previous: StateHash, record: Omit<RollRecord, 'chainHash'>): StateHash {
  return StateHash.ofText(previous + canonicalRollRecord(record))
}

function headHash(state: HistoryState): StateHash {
  return state.records.at(-1)?.chainHash ?? state.baseHash
}

function append(state: HistoryState, record: RollRecord): HistoryState {
  // 届いた記録の連鎖ハッシュは使わず、自分の手元の履歴から計算し直す。
  // 手元がホストとずれていれば、履歴のハッシュが食い違って全量の再読込になる（H-7）
  const appended = [...state.records, { ...record, chainHash: chainHash(headHash(state), record) }]
  const dropped = appended.length > MAX_RECORDS ? appended.slice(0, -MAX_RECORDS) : []

  return {
    ...state,
    records: dropped.length > 0 ? appended.slice(-MAX_RECORDS) : appended,
    nextSequenceNo: record.sequenceNo + 1,
    baseHash: dropped.at(-1)?.chainHash ?? state.baseHash,
  }
}

/** 取り消して振り直したときに置き換えられた記録（ほかの記録の `replaces` から指されているもの。H-5）。 */
function replacedRollIds(state: HistoryState): ReadonlySet<RollId> {
  return new Set(
    state.records
      .map((record) => record.replaces)
      .filter((rollId): rollId is RollId => rollId !== null),
  )
}

export const RollHistory = {
  /** 保存する記録の上限（H-4）。超えたら古いものから消す。 */
  MAX_RECORDS,

  /** 空の履歴。 */
  empty(roomId: RoomId): HistoryState {
    return {
      roomId,
      resetCount: 0,
      records: [],
      nextSequenceNo: 1,
      baseHash: initialHash(roomId, 0),
    }
  },

  /** 履歴のハッシュ（最新の記録の連鎖ハッシュ。記録がなければ `baseHash`）。 */
  headHash,

  /**
   * 記録の連鎖ハッシュが、`baseHash` から順に計算し直した値と一致するか。
   * 全量を受け取ったときに、届いた連鎖ハッシュをそのまま信じないために使う（H-7）。
   */
  isConsistent(state: HistoryState): boolean {
    let previous = state.baseHash
    for (const record of state.records) {
      if (chainHash(previous, record) !== record.chainHash) {
        return false
      }
      previous = record.chainHash
    }

    return true
  },

  /** ロールのときに、下書きに通し番号と連鎖ハッシュを付けて記録にする（ホストが使う。履歴はまだ変えない）。 */
  createRecord(state: HistoryState, draft: RollDraft): RollRecord {
    requireIntegerInRange('振った時刻', draft.rolledAt, 0, Number.MAX_SAFE_INTEGER)
    const content = { ...draft, sequenceNo: state.nextSequenceNo }

    return { ...content, chainHash: chainHash(headHash(state), content) }
  },

  /** イベントを履歴に当てはめる。ホストもゲストの複製も、履歴はこの関数だけで変える。 */
  apply(state: HistoryState, event: HistoryEvent): HistoryState {
    switch (event.type) {
      case 'DiceRolled':
        return append(state, event.record)
      case 'HistoryReset': {
        const resetCount = state.resetCount + 1

        return {
          ...state,
          resetCount,
          records: [],
          nextSequenceNo: 1,
          baseHash: initialHash(state.roomId, resetCount),
        }
      }
    }
  },

  /** 履歴を変えるイベントか。 */
  isHistoryEvent(event: { readonly type: string }): event is HistoryEvent {
    return event.type === 'DiceRolled' || event.type === 'HistoryReset'
  },

  replacedRollIds,

  /** 出目の統計（UC-11。H-5, H-8）。 */
  stats(state: HistoryState, diceCount: DiceCount): OutcomeStats {
    const replaced = replacedRollIds(state)
    const counted = state.records.filter(
      (record) => record.outcome.faces.length === diceCount && !replaced.has(record.rollId),
    )

    const countBySum = new Map<number, number>()
    for (let sum = diceCount * DieFace.MIN; sum <= diceCount * DieFace.MAX; sum++) {
      countBySum.set(sum, 0)
    }
    const countByFace = new Map<DieFace, number>(DieFace.ALL.map((face) => [face, 0]))
    for (const { outcome } of counted) {
      const sum = outcome.faces.reduce((total, face) => total + face, 0)
      countBySum.set(sum, (countBySum.get(sum) ?? 0) + 1)
      for (const face of outcome.faces) {
        countByFace.set(face, (countByFace.get(face) ?? 0) + 1)
      }
    }

    const totalRolls = counted.length
    const probabilities = sumProbabilities(diceCount)

    return {
      diceCount,
      totalRolls,
      countBySum,
      countByFace,
      expectedBySum: new Map(
        [...countBySum.keys()].map((sum) => [sum, totalRolls * (probabilities.get(sum) ?? 0)]),
      ),
      expectedByFace: new Map(
        DieFace.ALL.map((face) => [face, (totalRolls * diceCount) / DieFace.ALL.length]),
      ),
    }
  },

  /**
   * 表示と書き出しに使う名前（H-9）。ルームにいるプレイヤーは今の名前、いなくなったプレイヤーは記録に残した名前。
   *
   * @param currentNames ルームにいるプレイヤーの今の名前
   */
  displayName(
    playerId: PlayerId,
    recordedName: PlayerName,
    currentNames: ReadonlyMap<PlayerId, PlayerName>,
  ): PlayerName {
    return currentNames.get(playerId) ?? recordedName
  },
}
