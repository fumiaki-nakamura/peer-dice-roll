<script setup lang="ts">
import { Check, Copy, FileDown, Play, X } from '@lucide/vue'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { type ExportLabels, HistoryExport } from '../../application/export/HistoryExport'
import { type HistoryState, RollHistory } from '../../domain/history/RollHistory'
import { DiceOutcome } from '../../domain/shared/DiceOutcome'
import type { PlayerId } from '../../domain/shared/PlayerId'
import type { PlayerName } from '../../domain/shared/PlayerName'
import type { RollRecord } from '../../domain/history/RollRecord'
import type { RollId } from '../../domain/shared/RollId'
import { useUiServices } from '../context'
import DieFaceIcon from './DieFaceIcon.vue'
import IconButton from './IconButton.vue'

/**
 * ロール履歴（UC-10）。新しい順。ダイスが見えるよう、一度に見せるのは5件ほどにし、残りはスクロールで見せる。
 * 振り直し前の記録には印を付ける（H-5）。
 * 履歴をクリップボードにコピー（UC-39）・CSV で保存（UC-40）できる。どちらも通信せず、この端末の履歴の複製から作る。
 */
const props = defineProps<{
  history: HistoryState
  /** ルームにいるプレイヤーの今の名前（H-9）。 */
  currentNames: ReadonlyMap<PlayerId, PlayerName>
  /** まだ見せない記録（演出中のロール。結果が先に分からないように）。 */
  hiddenRollId?: RollId | null
  /** 見直せる記録（UC-37。保存してあるもの）。 */
  reviewable?: ReadonlySet<RollId>
  /** いま見直しを始められるか（本番の再生中は始められない）。 */
  canReview?: boolean
  /** いま見直している記録（一覧で目立たせる）。 */
  reviewingRollId?: RollId | null
}>()

const emit = defineEmits<{ review: [record: RollRecord] }>()

const i18n = useI18n()
const visible = computed<HistoryState>(() => ({
  ...props.history,
  records: props.history.records.filter((record) => record.rollId !== props.hiddenRollId),
}))
// 隠した記録が振り直しなら、置き換えられる前の記録の印も、見せるまで付けない
const replaced = computed(() => RollHistory.replacedRollIds(visible.value))
const records = computed(() => [...visible.value.records].reverse())

const { clipboard, files } = useUiServices()
const copied = ref(false)
/** 自動でコピーできなかったときに、手でコピーしてもらう文字。 */
const manualText = ref<string | null>(null)
const manualArea = useTemplateRef<HTMLTextAreaElement>('manualArea')

/** 書き出しの文言は、この端末の言語にする（07 の 4.6）。 */
const labels = computed<ExportLabels>(() => ({
  replaced: i18n.t('export.replaced'),
  onBehalfOf: (name) => i18n.t('export.onBehalfOf', { name }),
  round: (round) => i18n.t('export.round', { round }),
  methodKind: (kind) => i18n.t(`export.method.${kind}`),
  headers: {
    sequenceNo: i18n.t('export.headers.sequenceNo'),
    rolledAt: i18n.t('export.headers.rolledAt'),
    round: i18n.t('export.headers.round'),
    player: i18n.t('export.headers.player'),
    rolledBy: i18n.t('export.headers.rolledBy'),
    die: (index) => i18n.t('export.headers.die', { index }),
    sum: i18n.t('export.headers.sum'),
    replaced: i18n.t('export.headers.replaced'),
    methodKind: i18n.t('export.headers.methodKind'),
  },
}))

/** 履歴をクリップボードにコピーする。できなければ、選択済みの文字を出して手でコピーしてもらう（05）。 */
async function copy(): Promise<void> {
  const text = HistoryExport.text(visible.value, props.currentNames, labels.value)
  copied.value = await clipboard.writeText(text)
  if (!copied.value) {
    manualText.value = text
    await nextTick()
    manualArea.value?.select()
  }
}

async function saveCsv(): Promise<void> {
  await files.save({
    name: HistoryExport.fileName(Date.now()),
    type: 'text/csv;charset=utf-8',
    content: HistoryExport.csv(visible.value, props.currentNames, labels.value),
  })
}
</script>

<template>
  <section class="history">
    <div class="header">
      <!-- 見出しはシートが出すので、ここには操作だけを並べる -->
      <slot name="actions" />
      <!-- コピー・保存（ダウンロード）はアイコンだけで示す（U-1） -->
      <div v-if="records.length > 0" class="export">
        <IconButton
          class="copy"
          :label="copied ? i18n.t('history.copied') : i18n.t('history.copy')"
          @click="copy"
        >
          <Check v-if="copied" />
          <Copy v-else />
        </IconButton>
        <IconButton class="csv" :label="i18n.t('history.saveCsv')" @click="saveCsv">
          <FileDown />
        </IconButton>
      </div>
    </div>
    <p v-if="records.length === 0" class="muted">{{ i18n.t('history.empty') }}</p>
    <ol v-else>
      <li
        v-for="record in records"
        :key="record.rollId"
        :class="{
          replaced: replaced.has(record.rollId),
          reviewing: record.rollId === reviewingRollId,
        }"
        :aria-current="record.rollId === reviewingRollId || undefined"
      >
        <span class="seq">#{{ record.sequenceNo }}</span>
        <span class="name">
          {{ RollHistory.displayName(record.playerId, record.playerName, currentNames) }}
        </span>
        <span class="faces">
          <DieFaceIcon v-for="(face, index) in record.outcome.faces" :key="index" :face="face" />
        </span>
        <span class="sum">{{ DiceOutcome.sum(record.outcome) }}</span>
        <span v-if="replaced.has(record.rollId)" class="tag">{{ i18n.t('history.replaced') }}</span>
        <IconButton
          v-if="props.reviewable?.has(record.rollId)"
          class="review"
          :label="i18n.t('history.review', { seq: record.sequenceNo })"
          :disabled="!props.canReview"
          @click="emit('review', record)"
        >
          <Play />
        </IconButton>
      </li>
    </ol>

    <!-- 自動でコピーできなかったとき（HTTPS でないなど）。選択済みの文字を手でコピーしてもらう -->
    <div v-if="manualText !== null" class="overlay" role="dialog" @click.self="manualText = null">
      <div class="dialog manual-copy">
        <IconButton class="close" :label="i18n.t('app.close')" @click="manualText = null">
          <X />
        </IconButton>
        <p>{{ i18n.t('history.copyManually') }}</p>
        <textarea ref="manualArea" readonly rows="8" :value="manualText" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.history {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.history ol {
  /* 5件と、続きがあることが分かるだけの6件目の端 */
  max-height: min(240px, 40dvh);
  margin: 0;
  padding: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
}

.header {
  display: flex;
  gap: 8px;
  align-items: center;
}

.export {
  display: flex;
  gap: 4px;
  margin-left: auto;
}

.manual-copy textarea {
  width: 100%;
  font: inherit;
  font-size: 0.85rem;
}

.history li {
  display: flex;
  gap: 8px;
  align-items: center;
  min-height: 44px;
  border-bottom: 1px solid var(--line);
}

.history li.reviewing {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.seq {
  min-width: 3em;
  color: var(--muted);
}

.name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.faces {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  font-size: 1.4em;
}

.sum {
  min-width: 2em;
  font-weight: bold;
  text-align: right;
}

.replaced .faces,
.replaced .sum {
  text-decoration: line-through;
  opacity: 0.5;
}

.tag {
  font-size: 0.8em;
  color: var(--muted);
}
</style>
