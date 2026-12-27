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
  /** 画面を覆わず、置いた場所に並べる。上のダイスを見ながら使うシート（履歴）で使う。 */
  docked?: boolean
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
      const target = opener
      opener = null
      // 開いている間は隠れているボタン（下のタブ）にも戻せるよう、表示が戻るのを待つ
      await nextTick()
      if (!props.open && target instanceof HTMLElement) {
        target.focus()
      }
    }
  },
)
onScopeDispose(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div v-show="open" class="sheet-layer" :class="{ docked }" @click.self="emit('close')">
    <section
      ref="panel"
      class="sheet"
      role="dialog"
      :aria-modal="!docked"
      :aria-label="title"
      tabindex="-1"
    >
      <div class="sheet-header">
        <h2>{{ title }}</h2>
        <!-- 見出しの横に出す操作 -->
        <slot name="header" />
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

/* 画面が低いときは、上のダイスに重ならないよう、シートの側を縮める（中身の一覧がスクロールする） */
.docked {
  position: static;
  flex: 0 1 auto;
  align-items: stretch;
  min-height: 0;
  background: none;
}

.docked .sheet {
  gap: 0;
  max-width: none;
  max-height: none;
  padding: 0;
  border-radius: 0;
  /* 並べて置くので、下からせり上げると一瞬だけ画面の外にはみ出し、スクロールバーが出る。濃さだけを変える */
  animation-name: sheet-fade-in;
}

@keyframes sheet-in {
  from {
    transform: translateY(24px);
    opacity: 0;
  }
}

@keyframes sheet-fade-in {
  from {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sheet,
  .docked .sheet {
    animation: none;
  }
}
</style>
