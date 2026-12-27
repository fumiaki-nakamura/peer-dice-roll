<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { ElementSumCardMotion, prefersMotion } from '../sumCardMotion'
import { SumCardPacer } from '../sumCardPacer'

/**
 * 合計カード（01 の用語集の `SumCard`。旧実装の `DiceFaceSumCard` から移植）。3D の演出の上に重ねる。
 * 転がっている間は上面の合計を半透明で出し、変わるたびに裏返す。確定したら不透明にして、残像を出す。
 * 結果は下の行（`.last-roll`）でも文字で伝えるので、読み上げからは外す。
 */
const props = defineProps<{
  /** 転がり中か（軌跡が届くのを待っている間も含む）。 */
  rolling: boolean
  /** 出す合計。転がり中は上面の合計、それ以外は確定した合計。まだなければ `null`。 */
  sum: number | null
}>()

const card = useTemplateRef<HTMLElement>('card')
const face = useTemplateRef<HTMLElement>('face')
const afterimage = useTemplateRef<HTMLElement>('afterimage')
let motion: ElementSumCardMotion | null = null
let pacer: SumCardPacer | null = null

onMounted(() => {
  if (card.value === null || face.value === null || afterimage.value === null) {
    return
  }
  motion = new ElementSumCardMotion(
    { card: card.value, face: face.value, afterimage: afterimage.value },
    { animated: prefersMotion() },
  )
  pacer = new SumCardPacer(motion)
  if (props.rolling) {
    pacer.start(props.sum)
  } else {
    pacer.show(props.sum)
  }
})

onBeforeUnmount(() => {
  motion?.dispose()
})

watch(
  () => [props.rolling, props.sum] as const,
  ([rolling, sum], [wasRolling]) => {
    if (pacer === null) {
      return
    }
    if (rolling && !wasRolling) {
      pacer.start(sum)
    } else if (rolling) {
      pacer.change(sum)
    } else if (wasRolling) {
      pacer.settle(sum)
    } else {
      pacer.show(sum)
    }
  },
)
</script>

<template>
  <div class="sum-card-layer" aria-hidden="true">
    <div ref="card" class="sum-card">
      <span ref="face" class="face" />
      <span ref="afterimage" class="afterimage" />
    </div>
  </div>
</template>

<style scoped>
.sum-card-layer {
  position: absolute;
  inset: 0 0 auto;
  display: flex;
  justify-content: center;
  padding-top: 4%;
  pointer-events: none;
}

.sum-card {
  position: relative;
  min-width: 1.5em;
  font-size: clamp(2.5rem, 22cqmin, 6rem);
  font-weight: 700;
  line-height: 1;
  text-align: center;
  color: #fff;
  text-shadow: 0 2px 6px rgb(0 0 0 / 30%);
  font-variant-numeric: tabular-nums;
  transition: opacity 200ms;
}

.sum-card.rolling {
  opacity: 0.5;
  /* 旧実装と同じ揺れ（縦の軸で ±50°、1秒で1往復の正弦波）。真ん中（0°）から始める */
  animation: wobble 0.5s cubic-bezier(0.37, 0, 0.63, 1) -0.25s infinite alternate;
}

.face {
  display: inline-block;
}

.afterimage {
  position: absolute;
  inset: 0;
  opacity: 0;
  text-shadow: 0 0 10px #fff;
}

@keyframes wobble {
  from {
    transform: rotateY(-50deg);
  }
  to {
    transform: rotateY(50deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .sum-card.rolling {
    animation: none;
  }
}
</style>
