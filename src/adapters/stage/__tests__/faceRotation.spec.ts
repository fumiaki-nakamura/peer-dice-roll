import { describe, expect, it } from 'vitest'
import { DieFace } from '../../../domain/shared/DieFace'
import { FACE_AXES, topFaceOf } from '../../trajectory/geometry'
import { faceRotationOf } from '../faceRotation'
import { type Quaternion, fromAxisAngle, multiply } from '../quaternion'

/** 面 `face` が真上を向き、さらに鉛直軸のまわりに `yawDegrees` 回った、物理のダイスの姿勢。 */
function restingWith(face: DieFace, yawDegrees: number): Quaternion {
  const { axis, sign } = FACE_AXES.find((entry) => entry.face === face)!
  // 面の軸を +Y に向ける回転
  let up: Quaternion
  if (axis === 'y') {
    up = sign === 1 ? [0, 0, 0, 1] : fromAxisAngle([1, 0, 0], Math.PI)
  } else if (axis === 'x') {
    up = fromAxisAngle([0, 0, 1], (sign * Math.PI) / 2)
  } else {
    up = fromAxisAngle([1, 0, 0], (-sign * Math.PI) / 2)
  }
  const yaw = fromAxisAngle([0, 1, 0], (yawDegrees * Math.PI) / 180)
  const out = [0, 0, 0, 0]
  multiply(yaw, 0, up, 0, out, 0)

  return out as unknown as Quaternion
}

describe('faceRotationOf', () => {
  it('物理の姿勢の上面を確かめる手がかり: 面を上に向けた姿勢では、その面が上', () => {
    for (const face of DieFace.ALL) {
      const [x, y, z, w] = restingWith(face, 37)
      expect(topFaceOf(x, y, z, w).face).toBe(face)
    }
  })

  it('36 通りすべてで、自然な出目で止まった姿勢に面の回転を足すと、目標の出目が真上を向く', () => {
    for (const natural of DieFace.ALL) {
      for (const target of DieFace.ALL) {
        for (const yaw of [0, 23, 145, 290]) {
          const physics = restingWith(natural, yaw)
          const rendered = [0, 0, 0, 0]
          multiply(physics, 0, faceRotationOf(natural, target), 0, rendered, 0)

          const top = topFaceOf(rendered[0]!, rendered[1]!, rendered[2]!, rendered[3]!)
          expect(top.face, `${natural} → ${target}`).toBe(target)
          expect(top.alignment).toBeCloseTo(1, 9)
        }
      }
    }
  })

  it('同じ面なら回さない。隣の面は 90°、向かいの面は 180°', () => {
    const angleOf = (q: Quaternion) => (2 * Math.acos(Math.min(1, Math.abs(q[3]))) * 180) / Math.PI

    expect(faceRotationOf(DieFace.of(3), DieFace.of(3))).toEqual([0, 0, 0, 1])
    expect(angleOf(faceRotationOf(DieFace.of(1), DieFace.of(2)))).toBeCloseTo(90, 9)
    expect(angleOf(faceRotationOf(DieFace.of(1), DieFace.of(6)))).toBeCloseTo(180, 9)
    expect(angleOf(faceRotationOf(DieFace.of(2), DieFace.of(5)))).toBeCloseTo(180, 9)
  })
})
