<script setup lang="ts">
import { X } from '@lucide/vue'
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import IconButton from './IconButton.vue'

/** 出目方式の説明（UC-14）。設定の「？」から開く。名前だけでは分からない人のために、違いと選び方を文章で伝える。 */
const emit = defineEmits<{ close: [] }>()
const i18n = useI18n()

/** 方式ごとの段落（`settings.help` のキー）。 */
const SECTIONS = {
  uniform: ['uniform1', 'uniform2'],
  bag: ['bag1', 'bag2', 'bag3'],
  hybrid: ['hybrid1', 'hybrid2'],
} as const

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
  <!-- Esc では説明だけを閉じ、下のシートは閉じない -->
  <div
    class="overlay"
    role="dialog"
    aria-modal="true"
    :aria-label="i18n.t('settings.help.title')"
    @click.self="emit('close')"
    @keydown.esc.stop="emit('close')"
  >
    <div ref="panel" class="dialog outcome-help" tabindex="-1">
      <IconButton class="close" :label="i18n.t('app.close')" @click="emit('close')">
        <X />
      </IconButton>
      <h2>{{ i18n.t('settings.help.title') }}</h2>
      <div class="body">
        <section v-for="(paragraphs, kind) in SECTIONS" :key="kind">
          <h3>{{ i18n.t(`settings.${kind}`) }}</h3>
          <p v-for="key in paragraphs" :key="key">{{ i18n.t(`settings.help.${key}`) }}</p>
        </section>
        <section>
          <h3>{{ i18n.t('settings.help.paramsTitle') }}</h3>
          <dl>
            <dt>{{ i18n.t('settings.bagPercent') }}</dt>
            <dd>{{ i18n.t('settings.help.bagPercent') }}</dd>
            <dt>{{ i18n.t('settings.bagSetCount') }}</dt>
            <dd>{{ i18n.t('settings.help.bagSetCount') }}</dd>
            <dt>{{ i18n.t('settings.bagRefillThreshold') }}</dt>
            <dd>{{ i18n.t('settings.help.bagRefillThreshold') }}</dd>
            <dt>{{ i18n.t('settings.bagRefillSetCount') }}</dt>
            <dd>{{ i18n.t('settings.help.bagRefillSetCount') }}</dd>
          </dl>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.outcome-help {
  max-width: min(420px, 92vw);
  max-height: 85vh;
  text-align: left;
  outline: none;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  overflow-y: auto;
}

.outcome-help h2,
.outcome-help h3 {
  margin: 0;
}

.outcome-help h3 {
  font-size: 1rem;
}

.outcome-help p {
  margin: 6px 0 0;
  font-size: 0.9rem;
  line-height: 1.7;
}

.outcome-help dl {
  margin: 6px 0 0;
  font-size: 0.9rem;
  line-height: 1.7;
}

.outcome-help dt {
  font-weight: bold;
}

.outcome-help dd {
  margin: 0 0 8px;
}
</style>
