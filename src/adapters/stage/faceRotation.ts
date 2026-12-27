import type { DieFace } from '../../domain/shared/DieFace'
import { FACE_AXES } from '../trajectory/geometry'
import { IDENTITY, type Quaternion, fromAxisAngle } from './quaternion'

/*
 * 面の回転（09 の P-1。旧実装の `FaceRotationMap` の考え方）。
 *
 * 物理のダイスは目を彫っていない立方体なので（I-6）、どの面に何の目を描くかは自由に決められる。
 * 描くダイスの姿勢を「物理の姿勢 q ⊗ ローカルの回転 r」にし、r を
 * 「目標の出目の面の向き（ローカル）を、自然な出目の面の向き（ローカル）に重ねる回転」にすると、
 * 物理で自然な出目が上を向いて止まったとき、描くダイスでは目標の出目が上を向く。
 *
 * r は姿勢によらず一定なので、転がっている間ずっと同じ回転を足す（途中で目が入れ替わって見えることはない）。
 */

type Axis = readonly [number, number, number]

function axisOf(face: DieFace): Axis {
  const entry = FACE_AXES.find((candidate) => candidate.face === face)!

  return [
    entry.axis === 'x' ? entry.sign : 0,
    entry.axis === 'y' ? entry.sign : 0,
    entry.axis === 'z' ? entry.sign : 0,
  ]
}

function cross(a: Axis, b: Axis): Axis {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/**
 * 自然な出目 `natural` で止まる軌跡を、目標の出目 `target` に見せるためのローカルの回転。
 * 同じ面なら回さない。隣の面なら 90°、向かいの面なら 180° 回す。どの端末でも同じ回転になる。
 */
export function faceRotationOf(natural: DieFace, target: DieFace): Quaternion {
  if (natural === target) {
    return IDENTITY
  }

  const from = axisOf(target)
  const to = axisOf(natural)
  const axis = cross(from, to)
  if (axis.some((component) => component !== 0)) {
    // 隣の面: from × to のまわりに 90° 回すと、from が to に重なる
    return fromAxisAngle(axis, Math.PI / 2)
  }

  // 向かいの面: 面の軸と直交する軸のまわりに 180° 回す（x の面なら z 軸、それ以外は x 軸。決まった選び方）
  return fromAxisAngle(from[0] !== 0 ? [0, 0, 1] : [1, 0, 0], Math.PI)
}
