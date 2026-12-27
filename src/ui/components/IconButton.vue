<script setup lang="ts">
/**
 * アイコンだけのボタン（07 の U-1）。アイコンはスロットに Lucide の部品を入れる（U-7）。
 * 読み上げ用の名前を必ず付け、PC ではマウスを重ねると同じ名前を出す（U-5）。
 * `class`・`disabled`・`aria-pressed`・`@click` などは、そのままボタンに渡る。
 */
defineProps<{
  /** 読み上げ用の名前（翻訳した文言）。 */
  label: string
}>()
</script>

<template>
  <button type="button" class="icon" :aria-label="label" :title="label">
    <slot />
  </button>
</template>
