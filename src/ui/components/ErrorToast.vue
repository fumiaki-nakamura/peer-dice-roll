<script setup lang="ts">
import { CircleAlert, X } from '@lucide/vue'
import { onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import IconButton from './IconButton.vue'

/**
 * 操作が失敗した理由を、画面の上に重ねて短い間だけ出す（07 の U-10）。画面の高さを使わず、シートの上にも出る。
 * 知らせるたびに作り直して使う（同じ文言でも、もう一度出て、時間も数え直す）。
 */
defineProps<{ message: string }>()
const emit = defineEmits<{ close: [] }>()
const i18n = useI18n()

/** 自動で消えるまでの時間。2文くらいを余裕をもって読める長さ。 */
const VISIBLE_MS = 8_000
let timer: ReturnType<typeof setTimeout> | undefined

/** 触れている・フォーカスしている間は消さない（読んでいる途中や、閉じようとしている間に消えないように）。 */
function hold(): void {
  clearTimeout(timer)
}
function start(): void {
  clearTimeout(timer)
  timer = setTimeout(() => emit('close'), VISIBLE_MS)
}
onMounted(start)
onBeforeUnmount(hold)
</script>

<template>
  <div
    class="error-toast"
    role="alert"
    @pointerenter="hold"
    @pointerleave="start"
    @focusin="hold"
    @focusout="start"
  >
    <CircleAlert />
    <p>{{ message }}</p>
    <IconButton class="close-toast" :label="i18n.t('app.close')" @click="emit('close')">
      <X />
    </IconButton>
  </div>
</template>

<style scoped>
/* シート（20）やダイアログ（30）より手前。下の「振る」やタブを隠さないよう、見出しの下に出す */
.error-toast {
  position: fixed;
  top: calc(60px + env(safe-area-inset-top));
  left: 50%;
  z-index: 40;
  box-sizing: border-box;
  display: flex;
  gap: 8px;
  align-items: center;
  width: min(456px, calc(100vw - 24px));
  padding: 4px 4px 4px 12px;
  font-size: 0.9rem;
  color: var(--fg);
  background: var(--bg);
  border: 1px solid var(--danger);
  border-radius: 12px;
  box-shadow: 0 4px 16px rgb(0 0 0 / 40%);
  transform: translateX(-50%);
  animation: toast-in 180ms ease-out;
}

.error-toast > svg {
  color: var(--danger);
}

.error-toast p {
  flex: 1;
  min-width: 0;
  margin: 0;
}

.close-toast {
  flex: none;
  border: none;
}

@keyframes toast-in {
  from {
    transform: translate(-50%, -8px);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .error-toast {
    animation: none;
  }
}
</style>
