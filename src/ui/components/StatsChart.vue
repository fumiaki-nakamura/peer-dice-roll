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
 * 今のダイス数の記録だけを数え、振り直し前の記録は数えない（H-5, H-8）。1系列の棒グラフなので凡例は出さない。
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
type Bar = { label: string; name: string; count: number; face: DieFace | null }

/** 棒の並び。目ごとは、全ダイスの目の数を分母にする。 */
const bars = computed<Bar[]>(() =>
  mode.value === 'sum'
    ? [...stats.value.countBySum].map(([sum, count]) => ({
        label: String(sum),
        name: i18n.t('stats.sumLabel', { value: sum }),
        count,
        face: null,
      }))
    : [...stats.value.countByFace].map(([face, count]) => ({
        label: String(face),
        name: i18n.t('stats.faceLabel', { value: face }),
        count,
        face,
      })),
)
const denominator = computed(() =>
  mode.value === 'sum' ? stats.value.totalRolls : stats.value.totalRolls * stats.value.diceCount,
)
const max = computed(() => Math.max(1, ...bars.value.map((bar) => bar.count)))
/** いちばん多い棒（1つだけ、数を添える）。 */
const peak = computed(() => bars.value.findIndex((bar) => bar.count === max.value))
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
      <p class="readout" aria-live="polite">{{ readout }}</p>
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
          <!-- いちばん高い棒でも 80% にし、上に数を置く場所を残す -->
          <span class="bar" :style="{ height: `${(bar.count / max) * 80}%` }" />
        </div>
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
