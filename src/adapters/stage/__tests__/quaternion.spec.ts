import { describe, expect, it } from 'vitest'
import { IDENTITY, fromAxisAngle, multiply, slerp } from '../quaternion'

/** 四元数で回したベクトル。 */
function rotate(q: ArrayLike<number>, v: [number, number, number]): number[] {
  const out = [0, 0, 0, 0]
  const conjugate = [-q[0]!, -q[1]!, -q[2]!, q[3]!]
  const temp = [0, 0, 0, 0]
  multiply(q, 0, [...v, 0], 0, temp, 0)
  multiply(temp, 0, conjugate, 0, out, 0)

  return out.slice(0, 3)
}

describe('quaternion', () => {
  it('fromAxisAngle: z 軸まわりに 90° 回すと、x 軸が y 軸に重なる', () => {
    const result = rotate(fromAxisAngle([0, 0, 1], Math.PI / 2), [1, 0, 0])

    expect(result[0]).toBeCloseTo(0, 12)
    expect(result[1]).toBeCloseTo(1, 12)
    expect(result[2]).toBeCloseTo(0, 12)
  })

  it('multiply: a ⊗ b は、b の回転の後に a の回転', () => {
    const a = fromAxisAngle([0, 0, 1], Math.PI / 2)
    const b = fromAxisAngle([1, 0, 0], Math.PI / 2)
    const ab = [0, 0, 0, 0]
    multiply(a, 0, b, 0, ab, 0)

    // y →(b: x 軸まわり 90°) z →(a: z 軸まわり 90°) z
    const result = rotate(ab, [0, 1, 0])
    ;[0, 0, 1].forEach((expected, axis) => expect(result[axis]).toBeCloseTo(expected, 12))
  })

  it('slerp: 両端は元の値、途中は角度に比例し、長さは1', () => {
    const b = fromAxisAngle([0, 1, 0], Math.PI / 2)
    const out = [0, 0, 0, 0]

    slerp(IDENTITY, 0, b, 0, 0, out, 0)
    expect(out.map((value, i) => value - IDENTITY[i]!).every((d) => Math.abs(d) < 1e-12)).toBe(true)
    slerp(IDENTITY, 0, b, 0, 0.5, out, 0)
    const expected = fromAxisAngle([0, 1, 0], Math.PI / 4)
    out.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 12))
    expect(Math.hypot(...out)).toBeCloseTo(1, 12)
  })

  it('slerp: 符号が逆の四元数（同じ姿勢）でも、遠回りしない', () => {
    const b = fromAxisAngle([0, 1, 0], Math.PI / 2)
    const negated = b.map((value) => -value)
    const out = [0, 0, 0, 0]

    slerp(IDENTITY, 0, negated, 0, 0.5, out, 0)

    const expected = fromAxisAngle([0, 1, 0], Math.PI / 4)
    out.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 12))
  })
})
