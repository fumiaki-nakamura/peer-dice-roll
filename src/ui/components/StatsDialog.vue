<script setup lang="ts">
import { X } from '@lucide/vue'
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { HistoryState } from '../../domain/history/RollHistory'
import type { DiceCount } from '../../domain/shared/DiceCount'
import type { RollId } from '../../domain/shared/RollId'
import IconButton from './IconButton.vue'
import StatsChart from './StatsChart.vue'

/** 出目の統計（UC-11）。履歴の「統計」から開く。履歴の一覧とダイスの場所を取らないよう、上に重ねて出す。 */
defineProps<{
  history: HistoryState
  diceCount: DiceCount
  hiddenRollId: RollId | null
}>()
const emit = defineEmits<{ close: [] }>()
const i18n = useI18n()

const panel = useTemplateRef<HTMLElement>('panel')
const opener = document.activeElement
onMounted(() => panel.value?.focus())
onBeforeUnmount(() => {
  if (opener instanceof HTMLElement) {
    opener.focus()
  }
})
</script>

<template>
  <!-- Esc では統計だけを閉じ、下の履歴は閉じない -->
  <div
    class="overlay"
    role="dialog"
    aria-modal="true"
    :aria-label="i18n.t('stats.title')"
    @click.self="emit('close')"
    @keydown.esc.stop="emit('close')"
  >
    <div ref="panel" class="dialog stats-dialog" tabindex="-1">
      <IconButton class="close" :label="i18n.t('app.close')" @click="emit('close')">
        <X />
      </IconButton>
      <StatsChart :history="history" :dice-count="diceCount" :hidden-roll-id="hiddenRollId" />
    </div>
  </div>
</template>

<style scoped>
.stats-dialog {
  box-sizing: border-box;
  width: min(420px, 92vw);
  max-width: none;
  padding: 52px 16px 24px;
  text-align: left;
  outline: none;
}

/* 閉じるボタンは見出しの上の段にあるので、右を空けない */
.stats-dialog > .close + * {
  margin-right: 0;
}
</style>
