import { describe, expect, it } from 'vitest'
import { FACE_AXES, TRAY, isInsideTray, topFaceOf } from '../geometry'

/** 軸まわりに回す単位四元数 (x, y, z, w)。 */
function rotation(axis: 'x' | 'y' | 'z', degrees: number): [number, number, number, number] {
  const half = (degrees * Math.PI) / 180 / 2
  const sin = Math.sin(half)

  return [axis === 'x' ? sin : 0, axis === 'y' ? sin : 0, axis === 'z' ? sin : 0, Math.cos(half)]
}

describe('geometry', () => {
  it('向かい合う面の和は7で、6つの面がそろっている', () => {
    const faces = FACE_AXES.map(({ face }) => face)

    expect([...faces].sort()).toEqual([1, 2, 3, 4, 5, 6])
    for (const axis of ['x', 'y', 'z'] as const) {
      const [plus, minus] = FACE_AXES.filter((entry) => entry.axis === axis)
      expect(plus!.face + minus!.face).toBe(7)
    }
  })

  it.each<[string, [number, number, number, number], number]>([
    ['回転なし（+Y が上）', [0, 0, 0, 1], 1],
    ['Z 軸まわりに +90°（+X が上）', rotation('z', 90), 2],
    ['Z 軸まわりに -90°（-X が上）', rotation('z', -90), 5],
    ['X 軸まわりに -90°（+Z が上）', rotation('x', -90), 3],
    ['X 軸まわりに +90°（-Z が上）', rotation('x', 90), 4],
    ['X 軸まわりに 180°（-Y が上）', rotation('x', 180), 6],
    ['Y 軸まわりに回しても上面は変わらない', rotation('y', 137), 1],
  ])('%s → %i', (_, [x, y, z, w], face) => {
    const top = topFaceOf(x, y, z, w)

    expect(top.face).toBe(face)
    expect(top.alignment).toBeCloseTo(1, 12)
  })

  it('傾いていれば、そろい具合は傾きの cos になる', () => {
    const [x, y, z, w] = rotation('x', 10)

    const top = topFaceOf(x, y, z, w)

    expect(top.face).toBe(1)
    expect(top.alignment).toBeCloseTo(Math.cos((10 * Math.PI) / 180), 12)
  })

  it('トレイの中かどうか', () => {
    expect(isInsideTray(0, 0.5, 0)).toBe(true)
    expect(isInsideTray(TRAY.radius, 0.5, 0)).toBe(true)
    expect(isInsideTray(3, 0.5, 3)).toBe(false)
    expect(isInsideTray(0, -0.01, 0)).toBe(false)
    expect(isInsideTray(0, TRAY.height + 0.01, 0)).toBe(false)
  })
})
