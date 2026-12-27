import type { CollisionTarget, TrajectoryCollision } from '../../application/ports/Trajectory'

/** 衝突音の素材。ダイス同士と、ダイスとトレイ（床・壁）。 */
export type CollisionSample = 'dieToDie' | 'dieToTray'

/** 鳴らす衝突音。 */
export type CollisionSound = {
  readonly sample: CollisionSample
  /** 音量（0 以上。1 で素材のまま）。 */
  readonly gain: number
  /** 再生速度（音程。1 で素材のまま）。 */
  readonly playbackRate: number
  /** 左右の定位（−1: 左〜1: 右）。 */
  readonly pan: number
}

/** 衝突音を鳴らす（`ThreeStagePlayer` が再生時刻に合わせて呼ぶ。07 の `SoundPlayer`）。 */
export interface SoundPlayer {
  play(sound: CollisionSound): void
}

/** 衝突から音を求める式の定数。 */
export type CollisionSoundTuning = {
  /**
   * 音量と再生速度を、何で動かすか。
   * - `legacy`: 旧実装で実際に鳴っていた形。衝突の速さ→再生速度、角速度→音量
   * - `intended`: 旧実装が意図していた形。衝突の速さ→音量、角速度→再生速度
   * - `range`: 衝突の速さ→音量と再生速度の両方
   */
  readonly mapping: 'legacy' | 'intended' | 'range'
  /** 音量と再生速度の幅。動かす値（衝突の速さか角速度）が、いちばん小さいときと大きいときの値。 */
  readonly range: {
    readonly gain: readonly [lowest: number, highest: number]
    readonly playbackRate: readonly [lowest: number, highest: number]
  }
  /** 1 なら衝突の強さのまま。大きいほど、弱い・中くらいの衝突が幅の下のほうに寄る。 */
  readonly curve: number
  /** `range` で、衝突の速さ（補正した後）がこれ以上なら、いちばん強い衝突とみなす。 */
  readonly fullImpact: number
  /** `range` 以外で、衝突の速さに掛ける倍率（`atan` の中）。 */
  readonly impactScale: number
  /** 衝突の速さに掛ける、当たった相手ごとの補正。 */
  readonly impactCorrection: Readonly<Record<CollisionTarget, number>>
  /** 角速度の効き方 `atan(角速度 * spinScale - spinOffset)` の定数。 */
  readonly spinScale: number
  readonly spinOffset: number
  /** 床・壁との衝突でも、ダイスの角速度を使うか。使わなければ 0 とみなす。 */
  readonly traySpin: boolean
  /** ダイス同士のとき、角速度で動かすほうの値に掛ける倍率。 */
  readonly dieBoost: number
  /** 再生速度の下限。0 だと再生が終わらない。 */
  readonly minPlaybackRate: number
}

/** 音の調整パネルで聴きながら決めた値（2026-12-27。07 の 4.9）。 */
export const COLLISION_SOUND_TUNING: CollisionSoundTuning = {
  mapping: 'range',
  // 再生速度の下は、イヤホンで目立つ超低音が出ない高さにとどめる
  range: { gain: [0, 1], playbackRate: [0.45, 1.8] },
  curve: 2.8,
  fullImpact: 60,
  impactCorrection: { floor: 1, wall: 1, die: 1 },
  // ここから下は、`range` では使わない。旧実装の式の定数
  impactScale: 0.02,
  spinScale: 0.02,
  spinOffset: 2,
  traySpin: true,
  dieBoost: 1.5,
  // ここまで遅いと、音は低すぎて聞こえない
  minPlaybackRate: 0.05,
}

/**
 * 軌跡の衝突イベントから、鳴らす音を求める（07 の 4.9）。
 *
 * 強く当たるほど大きく高くし、弱い衝突は目立たせない。旧実装の式は、弱い衝突ほど超低音になり、音量は一定だったので使わない。
 * 左右の定位は、画面の上の左右の位置（`screenX`。−1: 左端〜1: 右端）をそのまま使う。
 */
export function collisionSoundOf(
  collision: TrajectoryCollision,
  screenX: number,
  tuning: CollisionSoundTuning = COLLISION_SOUND_TUNING,
): CollisionSound {
  const { target } = collision
  const { mapping, range } = tuning
  const hitsDie = target === 'die'

  // 衝突の強さと回転の速さを、それぞれ 0〜1 にする
  const impact = Math.abs(collision.impactVelocity) * tuning.impactCorrection[target]
  const strength =
    mapping === 'range'
      ? Math.min(1, impact / tuning.fullImpact)
      : Math.atan(impact * tuning.impactScale) / (Math.PI / 2)
  const angularVelocity = hitsDie || tuning.traySpin ? collision.angularVelocity : 0
  const spin = Math.atan(angularVelocity * tuning.spinScale - tuning.spinOffset) / Math.PI + 1 / 2

  const byImpact = ([lowest, highest]: readonly [number, number]) =>
    lowest + (highest - lowest) * strength ** tuning.curve
  const bySpin = ([lowest, highest]: readonly [number, number]) =>
    (lowest + (highest - lowest) * spin) * (hitsDie ? tuning.dieBoost : 1)
  const playbackRate = (mapping === 'intended' ? bySpin : byImpact)(range.playbackRate)

  return {
    sample: hitsDie ? 'dieToDie' : 'dieToTray',
    gain: (mapping === 'legacy' ? bySpin : byImpact)(range.gain),
    playbackRate: Math.max(tuning.minPlaybackRate, playbackRate),
    pan: Number.isFinite(screenX) ? Math.min(1, Math.max(-1, screenX)) : 0,
  }
}
