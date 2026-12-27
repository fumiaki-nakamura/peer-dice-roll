<script setup lang="ts">
import { X } from '@lucide/vue'
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUiServices } from '../context'
import IconButton from './IconButton.vue'

/**
 * カメラで招待の QR コードを読む（UC-05）。読み取った招待リンクを `result` で渡す。
 * 招待でない QR は無視して読み続ける。閉じたら（画面から消えたら）カメラを止める。
 */
const props = defineProps<{
  /** 読み取った文字列を、招待として受け取るか。 */
  accept: (text: string) => boolean
}>()

const emit = defineEmits<{
  result: [text: string]
  close: []
}>()

const { qrScanner } = useUiServices()
const i18n = useI18n()
const video = useTemplateRef<HTMLVideoElement>('video')
const failed = ref(false)
const controller = new AbortController()

onMounted(async () => {
  const element = video.value
  if (element === null) {
    return
  }
  try {
    const text = await qrScanner.scan(element, { accept: props.accept, signal: controller.signal })
    if (text !== null) {
      emit('result', text)
    }
  } catch (error) {
    // 許可されなかった・カメラがない。招待リンクの貼り付けで参加してもらう
    console.debug('[p2pdice] QR コードを読み取れなかった', error)
    failed.value = true
  }
})

onBeforeUnmount(() => controller.abort())
</script>

<template>
  <div class="overlay" role="dialog" :aria-label="i18n.t('room.scanQr')">
    <div class="scanner">
      <IconButton class="close" :label="i18n.t('app.close')" @click="emit('close')">
        <X />
      </IconButton>
      <p v-if="failed" class="failed" role="alert">{{ i18n.t('room.cameraFailed') }}</p>
      <div v-else class="viewport">
        <video ref="video" muted playsinline />
      </div>
      <p class="hint">{{ i18n.t('room.scanHint') }}</p>
    </div>
  </div>
</template>

<style scoped>
.scanner {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(360px, 90vw);
  padding: 48px 16px 16px;
  background: var(--bg);
  border-radius: 12px;
}

.close {
  position: absolute;
  top: 4px;
  right: 4px;
  min-width: 44px;
  font-size: 1.5rem;
  background: transparent;
  border: none;
}

.viewport {
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  background: #000;
  border-radius: 8px;
}

.viewport video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.failed {
  margin: 0;
  color: var(--danger);
}

.hint {
  margin: 0;
  font-size: 0.85rem;
  color: var(--muted);
}
</style>
