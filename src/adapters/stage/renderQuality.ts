import type { RenderQuality } from '../../application/ports/Storage'

/*
 * 描画の品質（09 の「描画の品質の設定」。Q-42）。描画だけの設定で、軌跡・出目・同期には影響しない。
 * three.js を読み込む前に決めるので、three.js には依存させない。
 * 各段の値は叩き台で、PoC で性能の低いスマホのフレームレートと見た目を確かめて決める。
 */

/** 品質の種類は、端末設定（`DevicePreferences`）に保存するものと同じ。 */
export type { RenderQuality }

export type QualityPreset = {
  /** ダイスのメッシュの1辺の分割数（角の丸めと目のくぼみの細かさ）。 */
  readonly segments: number
  /** 影の解像度。0 なら影を描かず、ダイスの下に丸い影の絵を置く。 */
  readonly shadowMapSize: number
  /** 画素の密度（`devicePixelRatio`）の上限。 */
  readonly maxPixelRatio: number
  readonly antialias: boolean
}

export const QUALITY_PRESETS: Readonly<Record<RenderQuality, QualityPreset>> = Object.freeze({
  // 64分割で1個 約4.9万三角形（旧実装と同じ）
  high: { segments: 64, shadowMapSize: 2048, maxPixelRatio: 2, antialias: true },
  // 24分割で1個 約7千三角形
  standard: { segments: 24, shadowMapSize: 1024, maxPixelRatio: 2, antialias: true },
  // 8分割で1個 約800三角形
  low: { segments: 8, shadowMapSize: 0, maxPixelRatio: 1, antialias: false },
})

/** 端末の性能の手がかり（`navigator` の一部）。取れない項目は `undefined`。 */
export type DeviceHints = {
  /** 端末のメモリの目安（GB）。Chromium 系だけ。 */
  readonly deviceMemory?: number
  /** CPU のコア数。 */
  readonly hardwareConcurrency?: number
}

/**
 * 利用者がまだ選んでいないときの品質。基本は「標準」で、低性能と分かるときだけ「低」にする。
 * 「高」は利用者が選んだときだけ。WebGL の GPU 名は使わない（iOS では役に立たず、端末の識別にも使われるため）。
 */
export function estimateQuality(hints: DeviceHints): RenderQuality {
  const lowMemory = hints.deviceMemory !== undefined && hints.deviceMemory <= 2
  const fewCores = hints.hardwareConcurrency !== undefined && hints.hardwareConcurrency <= 4

  return lowMemory || fewCores ? 'low' : 'standard'
}
