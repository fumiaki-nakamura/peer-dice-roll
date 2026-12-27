import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { DieFace } from '../../../../domain/shared/DieFace'
import { FACE_AXES } from '../../../trajectory/geometry'
import { PIP_LAYOUT, createDieGeometry, createPipPlatesGeometry } from '../diceGeometry'

describe('ダイスの形', () => {
  it('各面の目の数は、その面の出目と同じ', () => {
    for (const face of DieFace.ALL) {
      expect(PIP_LAYOUT[face]).toHaveLength(face)
    }
  })

  it('1辺1の立方体に収まり、分割数（描画の品質）で細かさが変わる', () => {
    const coarse = createDieGeometry(8)
    const fine = createDieGeometry(24)
    const box = new Box3().setFromBufferAttribute(fine.attributes.position as never)

    expect(box.min.toArray().every((value) => value >= -0.5 - 1e-6)).toBe(true)
    expect(box.max.toArray().every((value) => value <= 0.5 + 1e-6)).toBe(true)
    expect(fine.index!.count).toBeGreaterThan(coarse.index!.count * 5)
    expect(fine.attributes.normal).toBeDefined()
  })

  it('目のくぼみは、その面の目の位置にある（面の配置 FACE_AXES に合わせる）', () => {
    const geometry = createDieGeometry(24)
    const positions = geometry.attributes.position!
    const vertex = new Vector3()

    for (const { axis, sign, face } of FACE_AXES) {
      const index = { x: 0, y: 1, z: 2 }[axis]
      // 面の中心（目の1があるのは1の面と3・5の面だけ）がくぼんでいるか
      const centerDepth = Math.min(
        ...Array.from({ length: positions.count }, (_, i) => {
          vertex.fromBufferAttribute(positions, i)
          const others = [0, 1, 2].filter((other) => other !== index)
          const nearCenter = others.every((other) => Math.abs(vertex.getComponent(other)) < 0.01)
          return nearCenter && Math.sign(vertex.getComponent(index)) === sign
            ? Math.abs(vertex.getComponent(index))
            : 1
        }),
      )
      const hasCenterPip = PIP_LAYOUT[face]!.some(([u, v]) => u === 0 && v === 0)
      expect(centerDepth < 0.45, `面 ${face}`).toBe(hasCenterPip)
    }
  })

  it('目に色を付ける板は6枚で、1の目の面だけ赤（材質の番号 0）', () => {
    const geometry = createPipPlatesGeometry()

    expect(geometry.groups).toHaveLength(6)
    geometry.groups.forEach((group, index) => {
      expect(group.materialIndex).toBe(FACE_AXES[index]!.face === 1 ? 0 : 1)
    })
  })
})
