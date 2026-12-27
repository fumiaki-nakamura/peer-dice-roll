<script setup lang="ts">
import { ArrowRight, Ellipsis, Share, SquarePlus, X } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import IconButton from './IconButton.vue'

/**
 * iOS でホーム画面に追加する手順の案内（07 の 4.5）。iOS にはインストールの画面を出す仕組みがないため。
 * ホーム画面のアプリは Safari と保存が別になることも伝える。
 */
const emit = defineEmits<{ close: [] }>()
const i18n = useI18n()
</script>

<template>
  <div
    class="overlay"
    role="dialog"
    :aria-label="i18n.t('install.label')"
    @click.self="emit('close')"
  >
    <div class="dialog install-guide">
      <IconButton class="close" :label="i18n.t('app.close')" @click="emit('close')">
        <X />
      </IconButton>
      <h2>{{ i18n.t('install.label') }}</h2>
      <!--
        手順ごとに、押すものを図で示す（07 の 4.5）。Safari の画面を写すのではなく、押すボタンの形と名前だけを描く。
        図は文の補足なので、読み上げない
      -->
      <ol>
        <li>
          {{ i18n.t('install.iosShare') }}
          <div class="figure" aria-hidden="true">
            <span class="key"><Ellipsis /></span>
            <ArrowRight class="arrow" />
            <span class="key target"><Share />{{ i18n.t('install.figureShare') }}</span>
          </div>
        </li>
        <li>
          {{ i18n.t('install.iosAdd') }}
          <div class="figure" aria-hidden="true">
            <span class="row target">
              {{ i18n.t('install.figureAdd') }}
              <SquarePlus />
            </span>
          </div>
        </li>
        <li>
          {{ i18n.t('install.iosConfirm') }}
          <div class="figure end" aria-hidden="true">
            <span class="key target">{{ i18n.t('install.figureConfirm') }}</span>
          </div>
        </li>
      </ol>
      <p class="note">{{ i18n.t('install.iosNote') }}</p>
    </div>
  </div>
</template>

<style scoped>
.install-guide {
  text-align: left;
}

.install-guide h2 {
  margin: 0;
}

.install-guide ol {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding-left: 1.4em;
}

/* 図: 押すボタン（キー）や、選ぶ行を、枠で描く。押すものは強調の色にする */
.figure {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 6px;
}

.figure.end {
  justify-content: flex-end;
}

.key,
.row {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 6px 12px;
  font-size: 0.9rem;
  border: 1px solid var(--line);
  border-radius: 999px;
}

.row {
  flex: 1;
  justify-content: space-between;
  border-radius: 10px;
}

.target {
  color: var(--accent);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent);
}

.arrow {
  color: var(--muted);
}

.note {
  margin: 0;
  font-size: 0.85rem;
  color: var(--muted);
}
</style>
