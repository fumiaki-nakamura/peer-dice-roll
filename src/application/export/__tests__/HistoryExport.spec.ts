import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  hanakoId,
  rollDraft,
  rollId,
  roomId,
  taroId,
} from '../../../domain/history/__tests__/fixtures'
import { type HistoryState, RollHistory } from '../../../domain/history/RollHistory'
import type { RollDraft } from '../../../domain/history/RollRecord'
import { DiceOutcome } from '../../../domain/shared/DiceOutcome'
import type { PlayerId } from '../../../domain/shared/PlayerId'
import { PlayerName } from '../../../domain/shared/PlayerName'
import { type ExportLabels, HistoryExport } from '../HistoryExport'

const labels: ExportLabels = {
  replaced: '[取消]',
  onBehalfOf: (name) => `（代理: ${name}）`,
  round: (round) => `R${round}`,
  methodKind: (kind) => (kind === 'bag' ? 'バッグ' : '一様'),
  headers: {
    sequenceNo: '通し番号',
    rolledAt: '日時',
    round: 'ラウンド',
    player: 'プレイヤー',
    rolledBy: '振った人',
    die: (index) => `ダイス${index}`,
    sum: '合計',
    replaced: '取消',
    methodKind: '出目方式',
  },
}

/** 2026-10-27 20:15:03（日本時間）。 */
const BASE = Date.UTC(2026, 9, 27, 11, 15, 3)
const hanako = PlayerName.of('はなこ')

function historyOf(drafts: Partial<RollDraft>[]): HistoryState {
  return drafts.reduce((history, draft, index) => {
    const record = RollHistory.createRecord(
      history,
      rollDraft({ rollId: rollId(index + 1), rolledAt: BASE + index * 60_000, ...draft }),
    )
    return RollHistory.apply(history, { type: 'DiceRolled', record })
  }, RollHistory.empty(roomId))
}

/** 05 の例と同じ4件（振り直し前・代理を含む）。 */
function sampleHistory(): HistoryState {
  return historyOf([
    { outcome: DiceOutcome.of([3, 5]) },
    {
      playerId: hanakoId,
      playerName: hanako,
      rolledBy: hanakoId,
      rolledByName: hanako,
      outcome: DiceOutcome.of([1, 2]),
    },
    {
      playerId: hanakoId,
      playerName: hanako,
      rolledBy: hanakoId,
      rolledByName: hanako,
      outcome: DiceOutcome.of([6, 6]),
      replaces: rollId(2),
    },
    {
      round: 2,
      rolledBy: hanakoId,
      rolledByName: hanako,
      outcome: DiceOutcome.of([2, 4]),
      methodKind: 'bag',
    },
  ])
}

const noNames = new Map<PlayerId, PlayerName>()
let originalTimeZone: string | undefined

beforeAll(() => {
  originalTimeZone = process.env['TZ']
  process.env['TZ'] = 'Asia/Tokyo'
})

afterAll(() => {
  process.env['TZ'] = originalTimeZone
})

describe('HistoryExport.text（UC-39）', () => {
  it('1行1件・古い順。振り直し前の印、代理で振った人を添える', () => {
    expect(HistoryExport.text(sampleHistory(), noNames, labels).split('\n')).toEqual([
      '#1 20:15 R1 たろう 3, 5 = 8',
      '#2 20:16 R1 はなこ [取消] 1, 2 = 3',
      '#3 20:17 R1 はなこ 6, 6 = 12',
      '#4 20:18 R2 たろう（代理: はなこ） 2, 4 = 6',
    ])
  })

  it('フリー（ラウンドなし）では省き、ルームにいるプレイヤーは今の名前にする（H-9）', () => {
    const history = historyOf([{ round: null }])
    const names = new Map([[taroId, PlayerName.of('タロウ')]])

    expect(HistoryExport.text(history, names, labels)).toBe('#1 20:15 タロウ 3, 4 = 7')
  })
})

describe('HistoryExport.csv（UC-40）', () => {
  it('BOM 付き・CRLF。値はダブルクオートで囲み、日時は ISO 8601（オフセット付き）', () => {
    const csv = HistoryExport.csv(sampleHistory(), noNames, labels)

    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv.endsWith('\r\n')).toBe(true)
    const lines = csv.slice(1).trimEnd().split('\r\n')
    expect(lines[0]).toBe(
      '"通し番号","日時","ラウンド","プレイヤー","振った人","ダイス1","ダイス2","合計","取消","出目方式"',
    )
    expect(lines[1]).toBe(
      '"1","2026-10-27T20:15:03+09:00","1","たろう","たろう","3","5","8","","一様"',
    )
    // 振り直し前の記録は「取消」の列が 1
    expect(lines[2]).toBe(
      '"2","2026-10-27T20:16:03+09:00","1","はなこ","はなこ","1","2","3","1","一様"',
    )
    expect(lines[4]).toBe(
      '"4","2026-10-27T20:18:03+09:00","2","たろう","はなこ","2","4","6","","バッグ"',
    )
  })

  it('ダイスの列は最大のダイス数だけ作り、少ない記録は空にする', () => {
    const history = historyOf([
      { outcome: DiceOutcome.of([1, 2, 3]) },
      { outcome: DiceOutcome.of([6]) },
    ])

    const lines = HistoryExport.csv(history, noNames, labels).slice(1).trimEnd().split('\r\n')

    expect(lines[0]).toContain('"ダイス1","ダイス2","ダイス3","合計"')
    expect(lines[2]).toContain('"6","","","6"')
  })

  it("式として動く値の先頭に ' を付け、ダブルクオートは2つ重ねる（CSV インジェクション対策）", () => {
    const evil = PlayerName.of('=HYPERLINK("x")')
    const history = historyOf([{ playerName: evil, rolledByName: evil }])

    const csv = HistoryExport.csv(history, noNames, labels)

    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
  })
})

describe('HistoryExport.fileName', () => {
  it('p2p-dice-history-YYYYMMDD-HHmm.csv（端末の時刻）', () => {
    expect(HistoryExport.fileName(BASE)).toBe('p2p-dice-history-20261027-2015.csv')
  })
})
