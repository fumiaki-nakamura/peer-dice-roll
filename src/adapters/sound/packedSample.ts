/*
 * 効果音の素材は、そのまま再生できる形では置かない（docs/domain/08 の Q-56）。
 * 素材だけを取り出して使われにくくするためのもので、暗号ではない。詰めるのは `scripts/packSound.ts`。
 */

const SEED = 0x5d1ce

/** 素材を詰める・元に戻す。同じ乱数の列と XOR を取るだけなので、2回かけると元に戻る。 */
export function toggleSamplePacking(bytes: ArrayBuffer): ArrayBuffer {
  let random = SEED

  return Uint8Array.from(new Uint8Array(bytes), (byte) => {
    random = (Math.imul(random, 1_664_525) + 1_013_904_223) >>> 0

    return byte ^ (random >>> 24)
  }).buffer
}
