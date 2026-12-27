<script setup lang="ts">
import { X } from '@lucide/vue'
import licenses from 'virtual:third-party-licenses'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import IconButton from './IconButton.vue'

/**
 * クレジット（UC-24）。素材の出典と、使っているライブラリのライセンス。
 * ライブラリは直接使っているものを並べ、ライセンスの本文は、ビルドで書き出したファイル（すべての依存）で読めるようにする。
 */
const emit = defineEmits<{ close: [] }>()
const i18n = useI18n()

/** ライセンスの本文（ビルドで書き出す。scripts/thirdPartyLicenses.ts）。 */
const licensesUrl = `${import.meta.env.BASE_URL}third-party-licenses.txt`
const libraries = computed(() => licenses.filter((item) => item.direct))
</script>

<template>
  <div
    class="overlay"
    role="dialog"
    :aria-label="i18n.t('credits.title')"
    @click.self="emit('close')"
  >
    <div class="dialog credits">
      <IconButton class="close" :label="i18n.t('app.close')" @click="emit('close')">
        <X />
      </IconButton>
      <h2>{{ i18n.t('credits.title') }}</h2>

      <!-- 長いので中身だけを送る（閉じるのアイコンを見えたままにする） -->
      <div class="body">
        <section>
          <h3>{{ i18n.t('credits.assets') }}</h3>
          <dl>
            <dt>{{ i18n.t('credits.icon') }}</dt>
            <!-- CC BY の表記（題名・作者・出典・ライセンス）。言語によらず同じ形にする -->
            <dd>
              <a
                href="https://game-icons.net/1x1/delapouite/rolling-dices.html"
                target="_blank"
                rel="noopener noreferrer"
                >Rolling dices</a
              >
              by Delapouite (game-icons.net),
              <a
                href="https://creativecommons.org/licenses/by/3.0/"
                target="_blank"
                rel="noopener noreferrer"
                >CC BY 3.0</a
              >
              <br />
              {{ i18n.t('credits.iconChanges') }}
            </dd>
            <dt>{{ i18n.t('credits.sound') }}</dt>
            <dd>{{ i18n.t('credits.soundOriginal') }}</dd>
          </dl>
        </section>

        <section>
          <h3>{{ i18n.t('credits.libraries') }}</h3>
          <ul class="libraries">
            <li v-for="library in libraries" :key="library.name">
              <a
                v-if="library.homepage !== null && library.homepage.startsWith('http')"
                :href="library.homepage"
                target="_blank"
                rel="noopener noreferrer"
                >{{ library.name }}</a
              >
              <span v-else>{{ library.name }}</span>
              <span class="muted">{{ library.version }} ・ {{ library.license }}</span>
            </li>
          </ul>
          <p>
            <a :href="licensesUrl" target="_blank" rel="noopener">{{
              i18n.t('credits.allLicenses')
            }}</a>
          </p>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.credits {
  max-width: min(420px, 92vw);
  max-height: 85vh;
  text-align: left;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  overflow-y: auto;
}

.credits h2,
.credits h3 {
  margin: 0;
}

.credits h3 {
  font-size: 1rem;
}

.credits dl {
  margin: 8px 0 0;
}

.credits dt {
  font-weight: bold;
}

.credits dd {
  margin: 0 0 8px;
  font-size: 0.9rem;
}

.libraries {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  font-size: 0.9rem;
}

.libraries li {
  display: flex;
  gap: 8px;
  justify-content: space-between;
}

.muted {
  color: var(--muted);
}
</style>
