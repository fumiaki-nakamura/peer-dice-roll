<script setup lang="ts">
import { Check, Copy, Share2, X } from '@lucide/vue'
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUiServices } from '../context'
import { qrCodeDataUrl } from '../qrCode'
import IconButton from './IconButton.vue'

/**
 * 招待（UC-04）。QR コードの表示と拡大、リンクのコピー、端末の共有の画面での共有。
 * QR とリンクは同じ招待リンク（公開 URL で作る。M-2）。
 */
const props = defineProps<{
  inviteUrl: string
}>()

const { clipboard, share } = useUiServices()
const i18n = useI18n()
/** QR コードの画像。作り終わるまで `null`。 */
const qrSrc = ref<string | null>(null)
const enlarged = ref(false)
const copied = ref(false)
const shareFailed = ref(false)

watch(
  () => props.inviteUrl,
  async (url) => {
    qrSrc.value = null
    copied.value = false
    try {
      const src = await qrCodeDataUrl(url)
      if (url === props.inviteUrl) {
        qrSrc.value = src
      }
    } catch (error) {
      // QR が作れなくても、リンクのコピーと共有で招待できる
      console.debug('[p2pdice] 招待の QR コードを作れなかった', error)
    }
  },
  { immediate: true },
)

async function copy(): Promise<void> {
  copied.value = await clipboard.writeText(props.inviteUrl)
}

async function shareLink(): Promise<void> {
  const result = await share.share({ title: i18n.t('app.title'), url: props.inviteUrl })
  shareFailed.value = result === 'failed'
}
</script>

<template>
  <div class="invite-panel">
    <button
      type="button"
      class="qr"
      :disabled="qrSrc === null"
      :aria-label="i18n.t('room.qrEnlarge')"
      @click="enlarged = true"
    >
      <img v-if="qrSrc !== null" :src="qrSrc" :alt="i18n.t('room.qrAlt')" />
    </button>

    <div class="link">
      <label>
        {{ i18n.t('room.invite') }}
        <input
          type="text"
          readonly
          :value="inviteUrl"
          @focus="($event.target as HTMLInputElement).select()"
        />
      </label>
      <!-- コピー・共有はアイコンだけで示す（U-1） -->
      <div class="actions">
        <IconButton
          class="copy"
          :label="copied ? i18n.t('room.copied') : i18n.t('room.copy')"
          @click="copy"
        >
          <Check v-if="copied" />
          <Copy v-else />
        </IconButton>
        <IconButton
          v-if="share.available"
          class="share"
          :label="i18n.t('room.share')"
          @click="shareLink"
        >
          <Share2 />
        </IconButton>
      </div>
      <p v-if="shareFailed" class="hint" role="status">{{ i18n.t('room.shareFailed') }}</p>
    </div>

    <!-- 拡大した QR。読み取ってもらいやすいよう、画面いっぱいに白地で出す。どこを押しても閉じる -->
    <div
      v-if="enlarged && qrSrc !== null"
      class="qr-overlay"
      role="dialog"
      :aria-label="i18n.t('room.qrAlt')"
      @click="enlarged = false"
    >
      <img :src="qrSrc" :alt="i18n.t('room.qrAlt')" />
      <IconButton class="close" :label="i18n.t('app.close')"><X /></IconButton>
    </div>
  </div>
</template>

<style scoped>
.invite-panel {
  display: flex;
  flex: 1;
  gap: 12px;
  align-items: flex-start;
}

.qr {
  flex: none;
  width: 96px;
  height: 96px;
  padding: 0;
  overflow: hidden;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.qr img {
  display: block;
  width: 100%;
  height: 100%;
}

.link {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.link label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.actions {
  display: flex;
  gap: 8px;
}

.hint {
  margin: 0;
  font-size: 0.85rem;
  color: var(--muted);
}

.qr-overlay {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
}

.qr-overlay img {
  width: min(90vw, 90vh);
  height: min(90vw, 90vh);
}

.qr-overlay .close {
  position: absolute;
  top: 16px;
  right: 16px;
  min-width: 44px;
  font-size: 1.5rem;
  color: #1f2328;
  background: transparent;
  border: none;
}
</style>
