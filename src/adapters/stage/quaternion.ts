/*
 * 四元数 (x, y, z, w) の計算。描画のライブラリに依存しないよう、配列と位置で扱う
 * （軌跡の `Float32Array` から、複製を作らずに読み書きするため）。
 */

/** 四元数 (x, y, z, w)。 */
export type Quaternion = readonly [number, number, number, number]

/** 書き込める数の並び（`Float32Array`・`Float64Array`・配列）。 */
export type NumberArray = { [index: number]: number }

export const IDENTITY: Quaternion = [0, 0, 0, 1]

/** 単位ベクトル `axis` のまわりに `radians` 回す四元数。 */
export function fromAxisAngle(
  axis: readonly [number, number, number],
  radians: number,
): Quaternion {
  const sin = Math.sin(radians / 2)

  return [axis[0] * sin, axis[1] * sin, axis[2] * sin, Math.cos(radians / 2)]
}

/** a ⊗ b（b の回転の後に a の回転。ローカルの回転 b を足すなら、姿勢 a に右から掛ける）。 */
export function multiply(
  a: ArrayLike<number>,
  aOffset: number,
  b: ArrayLike<number>,
  bOffset: number,
  out: NumberArray,
  outOffset: number,
): void {
  const ax = a[aOffset]!
  const ay = a[aOffset + 1]!
  const az = a[aOffset + 2]!
  const aw = a[aOffset + 3]!
  const bx = b[bOffset]!
  const by = b[bOffset + 1]!
  const bz = b[bOffset + 2]!
  const bw = b[bOffset + 3]!

  out[outOffset] = aw * bx + ax * bw + ay * bz - az * by
  out[outOffset + 1] = aw * by - ax * bz + ay * bw + az * bx
  out[outOffset + 2] = aw * bz + ax * by - ay * bx + az * bw
  out[outOffset + 3] = aw * bw - ax * bx - ay * by - az * bz
}

/** 球面線形補間。t = 0 なら a、1 なら b。遠回りしないよう、内積が負なら b の符号を反転して補間する。 */
export function slerp(
  a: ArrayLike<number>,
  aOffset: number,
  b: ArrayLike<number>,
  bOffset: number,
  t: number,
  out: NumberArray,
  outOffset: number,
): void {
  let dot = 0
  for (let i = 0; i < 4; i++) {
    dot += a[aOffset + i]! * b[bOffset + i]!
  }
  const sign = dot < 0 ? -1 : 1
  dot *= sign

  let weightA: number
  let weightB: number
  if (dot > 0.9995) {
    // ほぼ同じ向きなら、線形補間して正規化する（sin が 0 に近く、割り算が不安定になるため）
    weightA = 1 - t
    weightB = t
  } else {
    const theta = Math.acos(dot)
    const sin = Math.sin(theta)
    weightA = Math.sin((1 - t) * theta) / sin
    weightB = Math.sin(t * theta) / sin
  }

  let length = 0
  const result = [0, 0, 0, 0]
  for (let i = 0; i < 4; i++) {
    result[i] = weightA * a[aOffset + i]! + sign * weightB * b[bOffset + i]!
    length += result[i]! ** 2
  }
  length = Math.sqrt(length)
  for (let i = 0; i < 4; i++) {
    out[outOffset + i] = result[i]! / length
  }
}
