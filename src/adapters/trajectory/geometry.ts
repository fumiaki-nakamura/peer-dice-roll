import { DieFace } from '../../domain/shared/DieFace'

/*
 * 軌跡の座標の取り決め。物理シミュレーション（ホストの Worker）と演出の再生（全端末）で共通に使う。
 * 物理エンジンには依存しない（再生側が cannon-es を読み込まないように。09 の I-4）。
 *
 * - 座標は y 軸が上。床は y = 0
 * - ダイスは1辺1の立方体で、位置はその中心
 * - トレイは中心が原点の円筒（旧実装と同じ寸法）
 *
 * 寸法や面の配置を変えたら、軌跡のデータ形式の版を上げる（違う版の端末どうしはつながない。Q-37）。
 */

/** トレイ（円筒）の寸法。 */
export const TRAY = Object.freeze({
  radius: 4,
  height: 7,
  /** 壁を近似する多角形の辺の数。 */
  wallSegments: 64,
})

/** ダイスの1辺の長さ。 */
export const DIE_SIZE = 1

/**
 * ダイスの面の配置。ローカル座標の軸の向き → その向きの面。向かい合う面の和は7（旧実装と同じ）。
 * 描画（目の位置）と面の回転も、この配置に合わせる。
 */
export const FACE_AXES: readonly {
  readonly axis: 'x' | 'y' | 'z'
  readonly sign: 1 | -1
  readonly face: DieFace
}[] = Object.freeze([
  { axis: 'x', sign: 1, face: DieFace.of(2) },
  { axis: 'x', sign: -1, face: DieFace.of(5) },
  { axis: 'y', sign: 1, face: DieFace.of(1) },
  { axis: 'y', sign: -1, face: DieFace.of(6) },
  { axis: 'z', sign: 1, face: DieFace.of(3) },
  { axis: 'z', sign: -1, face: DieFace.of(4) },
])

/** 上を向いている面と、その面の向きが真上とどれだけそろっているか（1 なら真上。cos の値）。 */
export type TopFace = { readonly face: DieFace; readonly alignment: number }

/**
 * 姿勢（単位四元数 x, y, z, w）のダイスで、上を向いている面。
 * 各ローカル軸を回転させた向きの y 成分（回転行列の2行目）を比べ、最も大きいものを選ぶ。
 */
export function topFaceOf(x: number, y: number, z: number, w: number): TopFace {
  const upward = {
    x: 2 * (x * y + w * z),
    y: 1 - 2 * (x * x + z * z),
    z: 2 * (y * z - w * x),
  }

  let best: TopFace = { face: DieFace.of(1), alignment: Number.NEGATIVE_INFINITY }
  for (const { axis, sign, face } of FACE_AXES) {
    const alignment = sign * upward[axis]
    if (alignment > best.alignment) {
      best = { face, alignment }
    }
  }

  return best
}

/** ダイスの中心がトレイの中（壁の内側で、床と天井の間）にあるか。すり抜けて外に出たものを見つけるのに使う。 */
export function isInsideTray(x: number, y: number, z: number): boolean {
  return x * x + z * z <= TRAY.radius ** 2 && y >= 0 && y <= TRAY.height
}
