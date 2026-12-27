<script setup lang="ts">
import { computed, ref } from 'vue'
import { PRESETS, type SoundLab, type SoundLabSettings } from './SoundLab'

/**
 * 音の調整パネル（デバッグ用）。`VITE_SOUND_LAB=true` のときだけ出る。
 * 画面を覆わないので、振りながら動かせる。利用者には見せないので、文言は日本語だけにする。
 */
const props = defineProps<{ lab: SoundLab }>()

const { settings, summary, preset: activePreset, base } = props.lab

type NumericKey = {
  [K in keyof SoundLabSettings]: SoundLabSettings[K] extends number ? K : never
}[keyof SoundLabSettings]
type Slider = {
  readonly key: NumericKey
  readonly label: string
  readonly min: number
  readonly max: number
  readonly step: number
  readonly hint?: string
}
type Group = {
  readonly title: string
  readonly sliders: Slider[]
}

const STRENGTH_LABELS = ['弱い衝突', '強い衝突'] as const
const SPIN_LABELS = ['遅い回転', '速い回転'] as const

/** 今の式で効くつまみだけを並べる。 */
const groups = computed<readonly Group[]>(() => [
  rangeGroup(settings.mapping),
  {
    title: '全体',
    sliders: [
      { key: 'volume', label: '音量', min: 0, max: 3, step: 0.05 },
      { key: 'rateScale', label: '高さ（再生速度）', min: 0.25, max: 4, step: 0.05 },
      { key: 'panWidth', label: '左右の広がり', min: 0, max: 1, step: 0.05, hint: '0 で中央' },
      {
        key: 'minImpact',
        label: '弱い衝突を消す',
        min: 0,
        max: 30,
        step: 0.5,
        hint: '上げると、鳴る数が減る',
      },
      {
        key: 'minIntervalMs',
        label: '音の間隔（ミリ秒）',
        min: 30,
        max: 300,
        step: 5,
        hint: '上げると、鳴る数が減る',
      },
    ],
  },
  {
    title: '衝突の強さの式',
    sliders: [
      settings.mapping === 'range'
        ? {
            key: 'fullImpact',
            label: '「強い」とみなす速さ',
            min: 10,
            max: 150,
            step: 5,
            hint: '下げると、強い音が増える',
          }
        : { key: 'impactScale', label: '強さの効き', min: 0.002, max: 0.1, step: 0.002 },
      { key: 'floorCorrection', label: '床の補正', min: 0.2, max: 4, step: 0.1 },
      { key: 'wallCorrection', label: '壁の補正', min: 0.2, max: 4, step: 0.1 },
      { key: 'dieCorrection', label: 'ダイス同士の補正', min: 0.2, max: 4, step: 0.1 },
      { key: 'minPlaybackRate', label: '高さの下限', min: 0.05, max: 1.5, step: 0.05 },
    ],
  },
  ...(settings.mapping === 'range' ? [] : [spinGroup(settings.mapping)]),
])

/** 音量と高さの幅。式によって、それぞれが衝突の強さと回転のどちらで動くかが違う。 */
function rangeGroup(mapping: SoundLabSettings['mapping']): Group {
  const [gainLow, gainHigh] = mapping === 'legacy' ? SPIN_LABELS : STRENGTH_LABELS
  const [rateLow, rateHigh] = mapping === 'intended' ? SPIN_LABELS : STRENGTH_LABELS

  return {
    title: '音の幅',
    sliders: [
      { key: 'gainLow', label: `音量: ${gainLow}`, min: 0, max: 3, step: 0.01 },
      { key: 'gainHigh', label: `音量: ${gainHigh}`, min: 0, max: 3, step: 0.01 },
      { key: 'rateLow', label: `高さ: ${rateLow}`, min: 0, max: 3, step: 0.01 },
      { key: 'rateHigh', label: `高さ: ${rateHigh}`, min: 0, max: 3, step: 0.01 },
      {
        key: 'curve',
        label: '弱い衝突の控えめさ',
        min: 0.3,
        max: 4,
        step: 0.1,
        hint: '上げると、弱い・中くらいの衝突が「弱い衝突」の値に近づく',
      },
    ],
  }
}

function spinGroup(mapping: 'legacy' | 'intended'): Group {
  return {
    title: '回転の式',
    sliders: [
      { key: 'spinScale', label: '回転の効き', min: 0, max: 0.1, step: 0.002 },
      { key: 'spinOffset', label: '基準のずれ', min: -2, max: 6, step: 0.1 },
      {
        key: 'dieBoost',
        label: `ダイス同士の${mapping === 'legacy' ? '音量' : '高さ'}の倍率`,
        min: 0.2,
        max: 4,
        step: 0.1,
      },
    ],
  }
}

const STRENGTHS = [
  { label: '弱', impact: 6 },
  { label: '中', impact: 20 },
  { label: '強', impact: 70 },
] as const
const TARGETS = [
  { label: '床', target: 'floor' },
  { label: '壁', target: 'wall' },
  { label: 'ダイス', target: 'die' },
] as const

const open = ref(true)
/** 手でコピーしてもらう JSON（自動でコピーできなかったとき）。 */
const manualJson = ref<string | null>(null)
const copied = ref(false)

const average = (sum: number) => (summary.played === 0 ? '—' : (sum / summary.played).toFixed(2))
const adjusted = computed(() =>
  Object.entries(base.value).some(
    ([key, value]) => settings[key as keyof SoundLabSettings] !== value,
  ),
)

/** 弱・中・強の衝突が、今の設定で床に当たったときの音量と高さ。 */
const floorLevels = computed(() =>
  STRENGTHS.map(({ label, impact }) => {
    const { gain, playbackRate } = props.lab.sampleSoundOf('floor', impact)
    return `${label} ${gain.toFixed(2)} / ${playbackRate.toFixed(2)}`
  }).join('、'),
)

function format(value: number): string {
  return String(Number(value.toFixed(3)))
}

async function copy(): Promise<void> {
  const json = props.lab.changesAsJson()
  try {
    await navigator.clipboard.writeText(json)
    copied.value = true
    manualJson.value = null
    setTimeout(() => (copied.value = false), 2000)
  } catch {
    manualJson.value = json
  }
}
</script>

<template>
  <button v-if="!open" type="button" class="lab-opener" @click="open = true">音の調整</button>
  <aside v-else class="lab" aria-label="音の調整">
    <header class="lab-header">
      <strong>音の調整</strong>
      <span class="debug-badge">デバッグ用</span>
      <button type="button" class="small" @click="open = false">たたむ</button>
    </header>

    <div class="lab-body">
      <section>
        <h3>聴き比べ</h3>
        <div class="row">
          <button
            v-for="preset in PRESETS"
            :key="preset.name"
            type="button"
            class="small"
            :title="preset.note"
            :aria-pressed="activePreset.name === preset.name"
            @click="lab.applyPreset(preset)"
          >
            {{ preset.name }}
          </button>
        </div>
        <p class="note">{{ activePreset.note }}{{ adjusted ? '（調整中）' : '' }}</p>
      </section>

      <section>
        <h3>試しに鳴らす</h3>
        <div v-for="{ label, target } in TARGETS" :key="target" class="row">
          <span class="target">{{ label }}</span>
          <button
            v-for="strength in STRENGTHS"
            :key="strength.label"
            type="button"
            class="small"
            :aria-label="`${label} ${strength.label}`"
            @click="lab.preview(target, strength.impact)"
          >
            {{ strength.label }}
          </button>
        </div>
        <button type="button" class="small" @click="lab.previewRaw()">素材をそのまま鳴らす</button>
        <p class="note">床の音量 / 高さ: {{ floorLevels }}</p>
        <p class="note">
          直近のロール: {{ summary.played }} 回（消した音 {{ summary.skipped }} 回）・平均の高さ
          {{ average(summary.rateSum) }}・平均の音量 {{ average(summary.gainSum) }}
        </p>
        <p class="note">画面右上の効果音が OFF だと鳴りません。</p>
      </section>

      <section class="choices">
        <label>
          式の使い方
          <select
            :value="settings.mapping"
            @change="
              lab.setMapping(
                ($event.target as HTMLSelectElement).value as SoundLabSettings['mapping'],
              )
            "
          >
            <option value="range">強さ→音量と高さ</option>
            <option value="legacy">強さ→高さ、回転→音量</option>
            <option value="intended">強さ→音量、回転→高さ</option>
          </select>
        </label>
        <label v-if="settings.mapping !== 'range'">
          床・壁でも回転を使う
          <input v-model="settings.traySpin" type="checkbox" />
        </label>
      </section>

      <details v-for="(group, index) in groups" :key="group.title" :open="index < 3">
        <summary>{{ group.title }}</summary>
        <div v-for="slider in group.sliders" :key="slider.key" class="slider">
          <div class="slider-head">
            <span>{{ slider.label }}</span>
            <button
              v-if="settings[slider.key] !== base[slider.key]"
              type="button"
              class="undo"
              :aria-label="`${slider.label}を元に戻す`"
              @click="settings[slider.key] = base[slider.key]"
            >
              {{ format(base[slider.key]) }} に戻す
            </button>
            <output :class="{ changed: settings[slider.key] !== base[slider.key] }">
              {{ format(settings[slider.key]) }}
            </output>
          </div>
          <input
            v-model.number="settings[slider.key]"
            type="range"
            :aria-label="slider.label"
            :min="slider.min"
            :max="slider.max"
            :step="slider.step"
          />
          <span v-if="slider.hint" class="note">{{ slider.hint }}</span>
        </div>
      </details>
    </div>

    <footer class="lab-footer">
      <button type="button" class="small" @click="copy">
        {{ copied ? 'コピーしました' : '変えた値をコピー' }}
      </button>
      <button type="button" class="small" @click="lab.applyPreset(activePreset)">
        調整をすべて戻す
      </button>
      <textarea v-if="manualJson !== null" readonly rows="4" :value="manualJson" />
    </footer>
  </aside>
</template>

<style scoped>
.lab,
.lab-opener {
  position: fixed;
  z-index: 50;
  background: var(--bg);
  border: 1px solid var(--line);
}

/* 狭い画面では上に出し、下にある「ダイスを振る」を押せるようにする */
.lab {
  inset: 0 0 auto;
  display: flex;
  flex-direction: column;
  max-height: 45dvh;
  font-size: 0.85rem;
  box-shadow: 0 8px 24px rgb(0 0 0 / 30%);
}

.lab-opener {
  top: 64px;
  left: 8px;
  min-height: 32px;
  font-size: 0.8rem;
}

@media (min-width: 1000px) {
  .lab {
    inset: 16px 16px 16px auto;
    width: calc(50vw - 240px - 32px);
    max-width: 380px;
    max-height: none;
    border-radius: 12px;
  }
}

.lab-header,
.lab-footer {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin: 0;
  padding: 8px 12px;
}

.lab-header {
  border-bottom: 1px solid var(--line);
}

.lab-header button {
  margin-left: auto;
}

.lab-footer {
  border-top: 1px solid var(--line);
}

.lab-footer textarea {
  width: 100%;
  font-size: 0.8rem;
}

.debug-badge {
  padding: 0 8px;
  font-size: 0.75rem;
  color: var(--warn);
  border: 1px solid currentColor;
  border-radius: 999px;
}

.lab-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  padding: 12px;
  overflow-y: auto;
}

h3 {
  margin: 0 0 8px;
  font-size: 0.9rem;
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}

.target {
  min-width: 3.5em;
}

button[aria-pressed='true'] {
  font-weight: bold;
  border-color: var(--accent);
}

.choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.choices label {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.choices select {
  min-height: 36px;
}

.choices input {
  min-height: 0;
  width: 20px;
  height: 20px;
}

summary {
  padding: 4px 0;
  font-weight: bold;
  cursor: pointer;
}

.slider {
  display: block;
  margin-top: 8px;
}

.slider-head {
  display: flex;
  gap: 8px;
  align-items: center;
  min-height: 24px;
}

.slider-head output {
  margin-left: auto;
}

.undo {
  min-height: 24px;
  padding: 0 8px;
  font-size: 0.75rem;
}

.slider input {
  width: 100%;
  min-height: 24px;
  padding: 0;
  accent-color: var(--accent);
}

output {
  font-variant-numeric: tabular-nums;
}

output.changed {
  font-weight: bold;
  color: var(--accent);
}

.note {
  margin: 4px 0 0;
  font-size: 0.8rem;
  color: var(--muted);
}
</style>
