<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import type { DieFace } from '../../domain/shared/DieFace'
import { useUiServices } from '../context'
import SumCard from './SumCard.vue'

/**
 * 3D の演出を描くキャンバスと、その上に重ねる合計カード。演出そのものは、ロールを受け取った再生の側
 * （RollPlayback → StagePlayer）が描く。ここでは、キャンバスと大きさを渡し、ドラッグでカメラを回す。
 */
const props = defineProps<{
  /** 演出していないときに置いておくダイスの数。 */
  diceCount: number
  /** 演出していないときに見せる出目。演出中や、まだ振っていないときは `null`。 */
  faces: readonly DieFace[] | null
  /** 合計カード（`SumCard` の同名の値）。 */
  rolling: boolean
  sum: number | null
}>()

const { stage } = useUiServices()
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
let observer: ResizeObserver | null = null
let dragging: { pointerId: number; x: number; y: number } | null = null

onMounted(() => {
  const element = canvas.value
  if (element === null) {
    return
  }
  stage.resize(element.clientWidth, element.clientHeight)
  stage.showDice(props.diceCount, props.faces)
  stage.attach(element)
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => stage.resize(element.clientWidth, element.clientHeight))
    observer.observe(element)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  stage.detach()
})

watch(
  () => [props.diceCount, props.faces] as const,
  ([diceCount, faces]) => stage.showDice(diceCount, faces),
)

function onPointerDown(event: PointerEvent): void {
  dragging = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
  canvas.value?.setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (dragging === null || dragging.pointerId !== event.pointerId) {
    return
  }
  stage.orbit(event.clientX - dragging.x, event.clientY - dragging.y)
  dragging = { ...dragging, x: event.clientX, y: event.clientY }
}

function onPointerUp(event: PointerEvent): void {
  if (dragging?.pointerId === event.pointerId) {
    dragging = null
  }
}
</script>

<template>
  <div class="dice-stage-frame">
    <canvas
      ref="canvas"
      class="dice-stage"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    />
    <SumCard :rolling="rolling" :sum="sum" />
    <!-- ダイスの上に重ねる知らせ -->
    <slot />
  </div>
</template>

<style scoped>
/* 残りの高さをすべて使う。合計の数字の大きさを、この領域に合わせる */
.dice-stage-frame {
  position: relative;
  flex: 1;
  min-height: 180px;
  container-type: size;
}

.dice-stage {
  display: block;
  width: 100%;
  height: 100%;
  /* ドラッグでカメラを回すので、ページのスクロールにしない */
  touch-action: none;
  border-radius: 12px;
  /* 旧実装の背景の緑。キャンバスは透過で描くので、ここの色が見える。明暗の設定では変えない */
  background: #65a30d;
}
</style>
