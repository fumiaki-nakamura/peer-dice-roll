<script setup lang="ts">
import { X } from '@lucide/vue'
import { nextTick, onScopeDispose, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import IconButton from './IconButton.vue'

/**
 * 下から出るシート（07 の U-9）。ときどき使う操作をまとめ、ふだんの画面から外す。
 * 閉じている間も中身は残す（入力の途中の文字などを失わないため）。
 */
const props = defineProps<{
  open: boolean
  title: string
  /** シートの中の操作が失敗した理由（シートの下に隠れないよう、ここに出す）。 */
  error?: string | null
}>()
const emit = defineEmits<{ close: [] }>()

const i18n = useI18n()
const panel = useTemplateRef<HTMLElement>('panel')
let opener: Element | null = null

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    emit('close')
  }
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      opener = document.activeElement
      window.addEventListener('keydown', onKeydown)
      await nextTick()
      panel.value?.focus()
    } else {
      window.removeEventListener('keydown', onKeydown)
      if (opener instanceof HTMLElement) {
        opener.focus()
      }
      opener = null
    }
  },
)
onScopeDispose(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div v-show="open" class="sheet-layer" @click.self="emit('close')">
    <section
      ref="panel"
      class="sheet"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      tabindex="-1"
    >
      <div class="sheet-header">
        <h2>{{ title }}</h2>
        <IconButton class="close-sheet" :label="i18n.t('app.close')" @click="emit('close')">
          <X />
        </IconButton>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="sheet-body"><slot /></div>
    </section>
  </div>
</template>

<style scoped>
.sheet-layer {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(0 0 0 / 45%);
}

.sheet {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 480px;
  max-height: 80dvh;
  padding: 8px 16px calc(16px + env(safe-area-inset-bottom));
  background: var(--bg);
  border-radius: 16px 16px 0 0;
  outline: none;
  animation: sheet-in 180ms ease-out;
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sheet-header h2 {
  margin: 0;
}

.close-sheet {
  margin-right: -12px;
  border: none;
}

.sheet-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

@keyframes sheet-in {
  from {
    transform: translateY(24px);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sheet {
    animation: none;
  }
}
</style>
