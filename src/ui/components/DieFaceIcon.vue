<script setup lang="ts">
import { Dice1, Dice2, Dice3, Dice4, Dice5, Dice6 } from '@lucide/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DieFace } from '../../domain/shared/DieFace'

/**
 * ダイスの目を、数字ではなく目（ピップ）の絵で示す（07 の U-3）。アイコンは Lucide にそろえる（U-7）。
 * 読み上げとマウスを重ねたときは、数で伝える。大きさは周りの文字の大きさに合わせる。
 */
const props = defineProps<{
  face: DieFace
}>()

const ICONS = [Dice1, Dice2, Dice3, Dice4, Dice5, Dice6] as const
const i18n = useI18n()
const icon = computed(() => ICONS[props.face - 1])
const label = computed(() => i18n.t('roll.face', { value: props.face }))
</script>

<template>
  <span class="die-face" :data-face="face" role="img" :aria-label="label" :title="label">
    <component :is="icon" />
  </span>
</template>

<style scoped>
.die-face {
  display: inline-flex;
  flex: none;
}

.die-face svg.lucide {
  width: 1em;
  height: 1em;
}
</style>
