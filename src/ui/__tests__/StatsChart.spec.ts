// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { rollDraft, roomId, rollId } from '../../domain/history/__tests__/fixtures'
import { type HistoryState, RollHistory } from '../../domain/history/RollHistory'
import { DiceCount } from '../../domain/shared/DiceCount'
import { DiceOutcome } from '../../domain/shared/DiceOutcome'
import type { RollId } from '../../domain/shared/RollId'
import StatsChart from '../components/StatsChart.vue'
import { createAppI18n } from '../i18n'
import { ja } from '../i18n/ja'

function historyOf(outcomes: number[][]): HistoryState {
  return outcomes.reduce((history, faces, index) => {
    const record = RollHistory.createRecord(
      history,
      rollDraft({ rollId: rollId(index + 1), outcome: DiceOutcome.of(faces) }),
    )
    return RollHistory.apply(history, { type: 'DiceRolled', record })
  }, RollHistory.empty(roomId))
}

function mountChart(history: HistoryState, hiddenRollId: RollId | null = null) {
  return mount(StatsChart, {
    props: { history, diceCount: DiceCount.of(2), hiddenRollId },
    global: { plugins: [createAppI18n('ja', ja)] },
  })
}

describe('StatsChart（UC-11）', () => {
  it('合計値ごと（既定）に、ありうる合計値の棒を並べ、いちばん多い棒にだけ数を添える', () => {
    const wrapper = mountChart(
      historyOf([
        [3, 4],
        [1, 6],
        [2, 2],
      ]),
    )

    expect(wrapper.find('.readout').text()).toBe('ダイス2個で振った 3 回の記録から')
    expect(wrapper.findAll('.column')).toHaveLength(11)
    expect(wrapper.findAll('.axis span').map((span) => span.text())).toEqual([
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
    ])
    expect(wrapper.findAll('.peak').map((peak) => peak.text())).toEqual(['2'])
    // 期待値の折れ線は、棒ごとの点に加え、両端を同じ傾きのままグラフの端（0 と 11）まで伸ばす
    const points = wrapper
      .find('.expected-line polyline')
      .attributes('points')!
      .split(' ')
      .map((point) => point.split(',').map(Number) as [number, number])
    expect(points.map(([x]) => x)).toEqual([
      0, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11,
    ])
    const slope = (from: number, to: number) =>
      (points[to]![1] - points[from]![1]) / (points[to]![0] - points[from]![0])
    expect(slope(0, 1)).toBeCloseTo(slope(1, 2))
    expect(slope(11, 12)).toBeCloseTo(slope(10, 11))
    expect(wrapper.find('.expected').text()).toBe('期待値')
    // 読み上げ用の表
    expect(wrapper.find('table').text()).toContain('合計 7')
  })

  it('棒に触れると、その値と割合を出す。目ごとに切り替えられる（Q-54）', async () => {
    const wrapper = mountChart(
      historyOf([
        [3, 4],
        [1, 6],
      ]),
    )

    await wrapper.findAll('.column')[5]!.trigger('click')
    expect(wrapper.find('.readout').text()).toBe('合計 7: 2 回（100%）')
    expect(wrapper.find('.expected').text()).toBe('期待値 0.3 回（17%）')

    await wrapper.find('button.mode-face').trigger('click')
    expect(wrapper.find('button.mode-face').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('.column')).toHaveLength(6)
    // 目ごとの目盛りは、数字ではなく目の絵（07 の U-3）
    expect(wrapper.findAll('.axis .die-face').map((face) => face.attributes('data-face'))).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ])
    await wrapper.findAll('.column')[0]!.trigger('click')
    // 目ごとは、全ダイスの目（2回×2個 = 4）を分母にする
    expect(wrapper.find('.readout').text()).toBe('1 の目: 1 回（25%）')
    expect(wrapper.find('.expected').text()).toBe('期待値 0.7 回（17%）')
  })

  it('演出中のロールは数えない（結果が先に分からないように）。記録がなければそう伝える', () => {
    const history = historyOf([[3, 4]])

    const wrapper = mountChart(history, history.records[0]!.rollId)

    expect(wrapper.find('.empty').text()).toContain('まだありません')
    expect(wrapper.find('.plot').exists()).toBe(false)
  })
})
