<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { Locale, RenderQuality } from '../../application/ports/Storage'

/**
 * 端末の設定（01 の `DevicePreferences`）。表示の言語（UC-42。07 の 4.6）と描画の品質（UC-43。Q-42）。
 * 保存は呼び出し元が行う（端末設定の書き込みを1か所にまとめるため）。
 */
const props = defineProps<{
  /** 利用者が選んだ言語。選んでいなければ `null`（ブラウザの言語に従う）。 */
  locale: Locale | null
  /** 自動のときに使う言語（ブラウザの言語から決めたもの）。 */
  browserLocale: Locale
  /** 利用者が選んだ品質。選んでいなければ `null`（自動）。 */
  renderQuality: RenderQuality | null
  /** 自動のときに使う品質（端末の性能の手がかりから推定したもの）。 */
  estimatedQuality: RenderQuality
}>()

const emit = defineEmits<{
  changeLocale: [locale: Locale | null]
  changeRenderQuality: [quality: RenderQuality | null]
}>()

/** 言語の名前は、その言語で書く（どの言語を表示していても、自分の言語を見つけられるように）。 */
const LANGUAGE_NAMES: Readonly<Record<Locale, string>> = { ja: '日本語', en: 'English' }
const LOCALES: readonly Locale[] = ['ja', 'en']

const i18n = useI18n()
/** 選べる品質（並べる順）。 */
const QUALITIES: readonly RenderQuality[] = ['high', 'standard', 'low']
/** `select` の値。自動は空文字にする。 */
const AUTO = ''

function onQualityChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  emit('changeRenderQuality', value === AUTO ? null : (value as RenderQuality))
}

function onLocaleChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  emit('changeLocale', value === AUTO ? null : (value as Locale))
}
</script>

<template>
  <section class="preferences">
    <label>
      {{ i18n.t('preferences.language') }}
      <select class="locale" :value="props.locale ?? AUTO" @change="onLocaleChange">
        <option :value="AUTO">
          {{
            i18n.t('preferences.languageAuto', { language: LANGUAGE_NAMES[props.browserLocale] })
          }}
        </option>
        <option v-for="locale in LOCALES" :key="locale" :value="locale">
          {{ LANGUAGE_NAMES[locale] }}
        </option>
      </select>
    </label>
    <label>
      {{ i18n.t('preferences.renderQuality') }}
      <select class="quality" :value="props.renderQuality ?? AUTO" @change="onQualityChange">
        <option :value="AUTO">
          {{
            i18n.t('preferences.qualityAuto', {
              quality: i18n.t(`preferences.quality.${props.estimatedQuality}`),
            })
          }}
        </option>
        <option v-for="quality in QUALITIES" :key="quality" :value="quality">
          {{ i18n.t(`preferences.quality.${quality}`) }}
        </option>
      </select>
    </label>
    <p class="muted">{{ i18n.t('preferences.renderQualityHint') }}</p>
  </section>
</template>

<style scoped>
.preferences {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.preferences label {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.muted {
  margin: 0;
  font-size: 0.85rem;
  color: var(--muted);
}
</style>
