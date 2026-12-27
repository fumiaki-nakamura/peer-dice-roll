import type { DiceOutcome } from '../../shared/DiceOutcome'

/** 出目の組ごとの出現回数（キーは `"1,2"` のように出目をつないだもの）。 */
export function countOutcomes(outcomes: readonly DiceOutcome[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const outcome of outcomes) {
    const key = outcome.faces.join(',')
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  return counts
}
