import { type HistoryState, RollHistory } from '../../domain/history/RollHistory'
import type { RollRecord } from '../../domain/history/RollRecord'
import { DiceOutcome } from '../../domain/shared/DiceOutcome'
import type { PlayerId } from '../../domain/shared/PlayerId'
import type { PlayerName } from '../../domain/shared/PlayerName'

/*
 * 履歴の書き出し（05 の「履歴の書き出しの形式」。UC-39・UC-40）。通信せずに、端末にある履歴の複製から作る純粋な関数。
 * 見出しや印の文言は、書き出した端末の言語のものを画面から受け取る（07 の 4.6）。
 */

/** 書き出しに使う文言（書き出した端末の言語）。 */
export type ExportLabels = {
  /** 振り直し前の記録の印（テキスト。例: `[取消]`）。 */
  readonly replaced: string
  /** 代理で振った人を添える（例: `（代理: はなこ）`）。 */
  readonly onBehalfOf: (name: string) => string
  /** ラウンド（テキスト。例: `R1`）。 */
  readonly round: (round: number) => string
  /** 出目方式の名前（CSV）。 */
  readonly methodKind: (kind: RollRecord['methodKind']) => string
  /** CSV の見出し。 */
  readonly headers: {
    readonly sequenceNo: string
    readonly rolledAt: string
    readonly round: string
    readonly player: string
    readonly rolledBy: string
    readonly die: (index: number) => string
    readonly sum: string
    readonly replaced: string
    readonly methodKind: string
  }
}

type Names = ReadonlyMap<PlayerId, PlayerName>

export const HistoryExport = {
  /**
   * クリップボード用のテキスト（UC-39）。1行1件、古い順。
   * `#1 20:15 R1 たろう 3, 5 = 8`。フリーならラウンドを省き、代理なら振った人を添え、振り直し前なら印を付ける。
   */
  text(history: HistoryState, currentNames: Names, labels: ExportLabels): string {
    const replaced = RollHistory.replacedRollIds(history)

    return history.records
      .map((record) => {
        const parts = [`#${record.sequenceNo}`, hourMinute(record.rolledAt)]
        if (record.round !== null) {
          parts.push(labels.round(record.round))
        }
        parts.push(playerLabel(record, currentNames, labels))
        if (replaced.has(record.rollId)) {
          parts.push(labels.replaced)
        }
        parts.push(`${record.outcome.faces.join(', ')} = ${DiceOutcome.sum(record.outcome)}`)

        return parts.join(' ')
      })
      .join('\n')
  },

  /**
   * CSV（UC-40）。BOM 付きの UTF-8 で開けるよう先頭に BOM を付け、改行は CRLF。値はすべてダブルクオートで囲む（RFC 4180）。
   * ダイスの列は、記録の中の最大のダイス数だけ作る（少ない記録は空）。
   */
  csv(history: HistoryState, currentNames: Names, labels: ExportLabels): string {
    const replaced = RollHistory.replacedRollIds(history)
    const diceColumns = Math.max(0, ...history.records.map((record) => record.outcome.faces.length))
    const { headers } = labels
    const rows: string[][] = [
      [
        headers.sequenceNo,
        headers.rolledAt,
        headers.round,
        headers.player,
        headers.rolledBy,
        ...Array.from({ length: diceColumns }, (_, i) => headers.die(i + 1)),
        headers.sum,
        headers.replaced,
        headers.methodKind,
      ],
      ...history.records.map((record) => [
        String(record.sequenceNo),
        isoWithOffset(record.rolledAt),
        record.round === null ? '' : String(record.round),
        RollHistory.displayName(record.playerId, record.playerName, currentNames),
        RollHistory.displayName(record.rolledBy, record.rolledByName, currentNames),
        ...Array.from({ length: diceColumns }, (_, i) => {
          const face = record.outcome.faces[i]
          return face === undefined ? '' : String(face)
        }),
        String(DiceOutcome.sum(record.outcome)),
        replaced.has(record.rollId) ? '1' : '',
        labels.methodKind(record.methodKind),
      ]),
    ]

    return `﻿${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
  },

  /** CSV のファイル名（`p2p-dice-history-YYYYMMDD-HHmm.csv`。端末の時刻）。 */
  fileName(now: number): string {
    const date = new Date(now)

    return `p2p-dice-history-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.csv`
  },
}

/** プレイヤーの名前。代理で振ったなら、振った人を添える（H-9 の名前で）。 */
function playerLabel(record: RollRecord, names: Names, labels: ExportLabels): string {
  const player = RollHistory.displayName(record.playerId, record.playerName, names)
  if (record.rolledBy === record.playerId) {
    return player
  }

  return `${player}${labels.onBehalfOf(RollHistory.displayName(record.rolledBy, record.rolledByName, names))}`
}

/**
 * CSV の1つの値。利用者が入れた文字列（プレイヤー名）が表計算ソフトで式として動かないよう、
 * `=` `+` `-` `@` タブ・CR で始まる値は先頭に `'` を付ける（CSV インジェクション対策）。
 */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value

  return `"${safe.replaceAll('"', '""')}"`
}

/** 端末の時刻の「時:分」。 */
function hourMinute(epochMs: number): string {
  const date = new Date(epochMs)

  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** ISO 8601（端末のタイムゾーンのオフセット付き。例: `2026-10-27T20:15:03+09:00`）。 */
function isoWithOffset(epochMs: number): string {
  const date = new Date(epochMs)
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const absolute = Math.abs(offset)

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
  )
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}
