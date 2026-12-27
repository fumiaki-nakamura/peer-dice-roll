<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { type HistoryState, RollHistory } from '../../domain/history/RollHistory'
import type { DiceCount } from '../../domain/shared/DiceCount'
import type { DieFace } from '../../domain/shared/DieFace'
import type { RollId } from '../../domain/shared/RollId'
import DieFaceIcon from './DieFaceIcon.vue'

/**
 * 出目の統計のグラフ（UC-11）。履歴の上に出す。「合計値ごと」（既定）と「目ごと」を切り替える（Q-54）。
 * 今のダイス数の記録だけを数え、振り直し前の記録は数えない（H-5, H-8）。
 * 棒（実際の回数）に、期待値の折れ線をうっすら重ねる。折れ線の凡例は、棒を指している間、その棒の期待値に変わる。
 */
const props = defineProps<{
  history: HistoryState
  diceCount: DiceCount
  /** まだ見せない記録（演出中のロール。結果が先に分からないように、数えない）。 */
  hiddenRollId?: RollId | null
}>()

type Mode = 'sum' | 'face'

const i18n = useI18n()
const mode = ref<Mode>('sum')
/** 指している棒（触れた・選んだ）。 */
const active = ref<number | null>(null)

const stats = computed(() =>
  RollHistory.stats(
    {
      ...props.history,
      records: props.history.records.filter((record) => record.rollId !== props.hiddenRollId),
    },
    props.diceCount,
  ),
)

/** 棒。目ごとなら、目盛りに出す目（`face`）を持つ。 */
type Bar = {
  label: string
  name: string
  count: number
  /** 出現回数の期待値。 */
  expected: number
  face: DieFace | null
}

/** 棒の並び。目ごとは、全ダイスの目の数を分母にする。 */
const bars = computed<Bar[]>(() =>
  mode.value === 'sum'
    ? [...stats.value.countBySum].map(([sum, count]) => ({
        label: String(sum),
        name: i18n.t('stats.sumLabel', { value: sum }),
        count,
        expected: stats.value.expectedBySum.get(sum) ?? 0,
        face: null,
      }))
    : [...stats.value.countByFace].map(([face, count]) => ({
        label: String(face),
        name: i18n.t('stats.faceLabel', { value: face }),
        count,
        expected: stats.value.expectedByFace.get(face) ?? 0,
        face,
      })),
)
const denominator = computed(() =>
  mode.value === 'sum' ? stats.value.totalRolls : stats.value.totalRolls * stats.value.diceCount,
)
/** いちばん多い棒（1つだけ、数を添える）。 */
const peak = computed(() => {
  const most = Math.max(...bars.value.map((bar) => bar.count))
  return bars.value.findIndex((bar) => bar.count === most)
})
/** グラフの縦の上限。期待値のほうが高いこともあるので、折れ線もはみ出さないようにする。 */
const max = computed(() => Math.max(1, ...bars.value.flatMap((bar) => [bar.count, bar.expected])))
/** いちばん高いところでも 80% にし、上に数を置く場所を残す。 */
const heightOf = (count: number): number => (count / max.value) * 80
/**
 * 折れ線の端を、棒の真ん中からグラフの端まで（棒の半分だけ）、直前の傾きのまま伸ばした点。
 * 途中で0回を下回るなら、0回になるところで止める。
 */
function extended(end: number, neighbor: number): { distance: number; expected: number } {
  const drop = neighbor - end
  const distance = drop > 0 ? Math.min(0.5, end / drop) : 0.5

  return { distance, expected: end - drop * distance }
}
/** 期待値の折れ線の点（横は棒1本を1、縦は上から 0〜100 とする座標）。 */
const expectedPoints = computed(() => {
  const values = bars.value.map((bar) => bar.expected)
  const left = extended(values[0]!, values[1]!)
  const right = extended(values.at(-1)!, values.at(-2)!)
  const points: [x: number, expected: number][] = [
    [0.5 - left.distance, left.expected],
    ...values.map((expected, index): [number, number] => [index + 0.5, expected]),
    [values.length - 0.5 + right.distance, right.expected],
  ]

  return points.map(([x, expected]) => `${x},${100 - heightOf(expected)}`).join(' ')
})
/** 下の目盛りは、多くても12個くらいにする（ダイス10個なら合計値は51通り）。 */
const labelStep = computed(() => Math.ceil(bars.value.length / 12))

/** 数えているダイスの数。ほかのダイス数の記録を数えないことを、さりげなく伝える。 */
const diceLabel = computed(() => i18n.t('stats.dice', { count: props.diceCount }, props.diceCount))
const readout = computed(() => {
  const index = active.value
  const bar = index === null ? undefined : bars.value[index]
  if (bar === undefined) {
    // 英語は1回なら単数形にする（3つ目の引数で単数と複数を選ぶ）
    return i18n.t(
      'stats.total',
      { count: stats.value.totalRolls, dice: diceLabel.value },
      stats.value.totalRolls,
    )
  }
  const percent = denominator.value === 0 ? 0 : Math.round((bar.count / denominator.value) * 100)

  return i18n.t('stats.readout', { name: bar.name, count: bar.count, percent })
})

/** 期待値の回数と割合。0に丸まるほど小さければ、0回と読めないように「<」で示す。 */
function expectedText(bar: Bar): string {
  const percent = (bar.expected / denominator.value) * 100

  return i18n.t('stats.expectedReadout', {
    // 回数が多ければ、小数は読む手間になるだけなので省く
    count: bar.expected < 0.05 ? '<0.1' : bar.expected.toFixed(bar.expected < 100 ? 1 : 0),
    percent: percent < 0.5 ? '<1' : Math.round(percent),
  })
}
const expectedReadout = computed(() => {
  const bar = active.value === null ? undefined : bars.value[active.value]

  return bar === undefined ? i18n.t('stats.expected') : expectedText(bar)
})

function select(next: Mode): void {
  mode.value = next
  active.value = null
}
</script>

<template>
  <section class="stats">
    <div class="header">
      <h2>{{ i18n.t('stats.title') }}</h2>
      <div class="modes" role="group" :aria-label="i18n.t('stats.title')">
        <button
          type="button"
          class="small mode-sum"
          :aria-pressed="mode === 'sum'"
          @click="select('sum')"
        >
          {{ i18n.t('stats.bySum') }}
        </button>
        <button
          type="button"
          class="small mode-face"
          :aria-pressed="mode === 'face'"
          @click="select('face')"
        >
          {{ i18n.t('stats.byFace') }}
        </button>
      </div>
    </div>

    <p v-if="stats.totalRolls === 0" class="empty muted">
      {{ i18n.t('stats.empty', { dice: diceLabel }) }}
    </p>
    <template v-else>
      <!-- 指している棒の値（触れていなければ、数えた回数） -->
      <div class="summary" aria-live="polite">
        <p class="readout">{{ readout }}</p>
        <p class="expected" :class="{ legend: active === null }">{{ expectedReadout }}</p>
      </div>
      <!-- 読み上げは下の表で行うので、グラフは飾りとして扱う -->
      <div class="plot" aria-hidden="true" @pointerleave="active = null">
        <div
          v-for="(bar, index) in bars"
          :key="bar.label"
          class="column"
          :class="{ active: active === index }"
          @pointerenter="active = index"
          @click="active = index"
        >
          <span v-if="index === peak" class="peak">{{ bar.count }}</span>
          <span class="bar" :style="{ height: `${heightOf(bar.count)}%` }" />
        </div>
        <svg class="expected-line" :viewBox="`0 0 ${bars.length} 100`" preserveAspectRatio="none">
          <polyline :points="expectedPoints" />
        </svg>
      </div>
      <!-- 目ごとは、数字ではなく目の絵で示す（07 の U-3） -->
      <div class="axis" aria-hidden="true">
        <span v-for="(bar, index) in bars" :key="bar.label">
          <DieFaceIcon v-if="bar.face !== null" :face="bar.face" />
          <template v-else>{{ index % labelStep === 0 ? bar.label : '' }}</template>
        </span>
      </div>
      <table class="visually-hidden">
        <caption>
          {{
            i18n.t('stats.title')
          }}
        </caption>
        <tbody>
          <tr v-for="bar in bars" :key="bar.label">
            <th scope="row">{{ bar.name }}</th>
            <td>{{ bar.count }}</td>
            <td>{{ expectedText(bar) }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </section>
</template>

<style scoped>
.stats {
  /* 1系列の色（検証済みの既定のパレットの1番目。ライト・ダークで別の段） */
  --series-1: #2a78d6;

  display: flex;
  flex-direction: column;
  gap: 8px;
}

@media (prefers-color-scheme: dark) {
  .stats {
    --series-1: #3987e5;
  }
}

.header {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.header h2 {
  margin: 0;
}

.modes {
  display: flex;
  gap: 4px;
}

.modes button[aria-pressed='true'] {
  font-weight: bold;
  border-color: var(--fg);
}

.summary {
  display: flex;
  flex-wrap: wrap;
  gap: 0 8px;
  align-items: baseline;
  justify-content: space-between;
}

/* 狭いと、棒を指したときに2行になる。グラフが上下に動かないよう、先に2行分を空けておく */
@media (max-width: 359px) {
  .summary {
    align-content: flex-start;
    min-height: 3rem;
  }
}

/* 期待値は補足なので、実際の回数より控えめにする */
.expected {
  margin: 0;
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}

/* 折れ線の凡例。棒を指している間は、桁が増えても1行に収まるように省く */
.expected.legend::before {
  display: inline-block;
  width: 16px;
  margin-right: 6px;
  vertical-align: middle;
  content: '';
  border-top: 2px dashed var(--muted);
}

.expected-line {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  /* 下の棒を指せるようにする */
  pointer-events: none;
}

.expected-line polyline {
  fill: none;
  stroke: var(--fg);
  stroke-dasharray: 4 3;
  stroke-width: 1.5px;
  opacity: 0.45;
  vector-effect: non-scaling-stroke;
}

.readout {
  margin: 0;
  font-size: 0.9rem;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}

.empty {
  margin: 0;
}

.plot,
.axis {
  display: grid;
  grid-auto-columns: 1fr;
  grid-auto-flow: column;
  /* 隣り合う棒の間に 2px のすき間 */
  gap: 2px;
}

.plot {
  position: relative;
  height: 96px;
  border-bottom: 1px solid var(--line);
}

/* 棒より広い当たり判定（列全体） */
.column {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  min-width: 0;
  height: 100%;
}

.bar {
  display: block;
  background: var(--series-1);
  /* 値の側の端だけを丸める（根元は基線に付ける） */
  border-radius: 4px 4px 0 0;
}

.column.active .bar {
  opacity: 0.75;
}

.peak {
  margin-bottom: 2px;
  font-size: 0.75rem;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--fg);
}

.axis .die-face {
  font-size: 1.25rem;
}

.axis span {
  overflow: visible;
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
  color: var(--muted);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
