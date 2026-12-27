<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { PlayerName } from '../../domain/shared/PlayerName'
import { errorMessage } from '../messages'

/** 名前の入力（UC-01。主プレイヤーの名前と、ルームの中での改名）。決定したら、確かめた名前を返す。 */
const props = defineProps<{
  initial: string
  /** 見出し。省くと「あなたの名前」。 */
  label?: string
  /** 「やめる」を出すか（ルームの中での改名・招待の参加のために名前を聞いているとき）。 */
  cancellable?: boolean
  /** 「やめる」の文言。省くと「やめる」。 */
  cancelLabel?: string
}>()
const emit = defineEmits<{ save: [name: string]; cancel: [] }>()

const i18n = useI18n()
const name = ref(props.initial)
const error = ref<string | null>(null)

function save(): void {
  try {
    emit('save', PlayerName.of(name.value))
    error.value = null
  } catch {
    error.value = errorMessage(i18n, 'INVALID_NAME')
  }
}
</script>

<template>
  <form class="name-form" @submit.prevent="save">
    <label>
      {{ props.label ?? i18n.t('name.label') }}
      <input
        v-model="name"
        type="text"
        autocomplete="nickname"
        :placeholder="i18n.t('name.placeholder')"
        :maxlength="PlayerName.MAX_LENGTH * 2"
      />
    </label>
    <button type="submit">{{ i18n.t('name.save') }}</button>
    <button v-if="props.cancellable" type="button" class="cancel" @click="emit('cancel')">
      {{ props.cancelLabel ?? i18n.t('name.cancel') }}
    </button>
    <p v-if="error !== null" class="error">{{ error }}</p>
  </form>
</template>

<style scoped>
.name-form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: end;
}

.name-form label {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}
</style>
