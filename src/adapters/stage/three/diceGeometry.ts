import { BoxGeometry, type BufferGeometry, PlaneGeometry, Vector3 } from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { DieFace } from '../../../domain/shared/DieFace'
import { DIE_SIZE, FACE_AXES } from '../../trajectory/geometry'

/*
 * 描画用のダイスの形（旧実装の `ThreeFactory.createBoxGeometry` / `createInnerGeometry` を移植）。
 * 角を丸めた立方体に、目のくぼみを頂点の変形で作り、内側の板で目に色を付ける（1の目だけ赤）。
 *
 * 目の配置は、面の配置（`FACE_AXES`）から決める。物理のダイスには目がないので（09 の I-6）、
 * 目を描くのはここだけ。面の回転（`faceRotationOf`）と合わせて、見せる出目が上を向く。
 */

/** 角の丸めの半径。 */
const EDGE_RADIUS = 0.07
/** 目のくぼみの半径。 */
const NOTCH_RADIUS = 0.12
/** 目のくぼみの深さの係数。 */
const NOTCH_DEPTH = 0.2
/** 目の間隔。 */
const PIP_OFFSET = 0.23
/** 目に色を付ける内側の板の、中心からの距離。 */
const INNER_PLANE_OFFSET = 0.48

const o = PIP_OFFSET

/**
 * 面ごとの目の位置。面の上の2つの座標 (u, v) で表す。u と v は、面の軸を除いた残りの軸を x, y, z の順に並べたもの
 * （x の面なら (y, z)、y の面なら (x, z)、z の面なら (x, y)）。旧実装と同じ配置。
 */
export const PIP_LAYOUT: Readonly<Record<DieFace, readonly (readonly [number, number])[]>> = {
  [DieFace.of(1)]: [[0, 0]],
  [DieFace.of(2)]: [
    [-o, -o],
    [o, o],
  ],
  [DieFace.of(3)]: [
    [o, -o],
    [0, 0],
    [-o, o],
  ],
  [DieFace.of(4)]: [
    [-o, -o],
    [-o, o],
    [o, -o],
    [o, o],
  ],
  [DieFace.of(5)]: [
    [-o, -o],
    [-o, o],
    [0, 0],
    [o, -o],
    [o, o],
  ],
  [DieFace.of(6)]: [
    [-o, -o],
    [-o, 0],
    [-o, o],
    [o, -o],
    [o, 0],
    [o, o],
  ],
}

const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const

/** 面の上の座標 (u, v) に使う軸（面の軸を除いた残り）。 */
function surfaceAxes(axis: 'x' | 'y' | 'z'): readonly [number, number] {
  return axis === 'x' ? [1, 2] : axis === 'y' ? [0, 2] : [0, 1]
}

/** くぼみの深さ（中心で最大、半径の外で0）。 */
function notchWave(value: number): number {
  return NOTCH_DEPTH * (Math.cos(Math.PI * Math.max(-1, Math.min(1, value / NOTCH_RADIUS))) + 1)
}

/** 角を丸め、目のくぼみを付けた立方体（1辺 `DIE_SIZE`）。`segments` は1辺の分割数（描画の品質）。 */
export function createDieGeometry(segments: number): BufferGeometry {
  const half = DIE_SIZE / 2
  const geometry = new BoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, segments, segments, segments)
  const positions = geometry.attributes.position!
  const inner = half - EDGE_RADIUS
  const position = new Vector3()

  for (let i = 0; i < positions.count; i++) {
    position.fromBufferAttribute(positions, i)
    roundCorner(position, inner)
    for (const { axis, sign, face } of FACE_AXES) {
      const index = AXIS_INDEX[axis]
      if (position.getComponent(index) !== sign * half) {
        continue
      }
      const [uAxis, vAxis] = surfaceAxes(axis)
      const u = position.getComponent(uAxis)
      const v = position.getComponent(vAxis)
      let depth = 0
      for (const [pu, pv] of PIP_LAYOUT[face]!) {
        depth += notchWave(u - pu) * notchWave(v - pv)
      }
      position.setComponent(index, position.getComponent(index) - sign * depth)
      break
    }
    positions.setXYZ(i, position.x, position.y, position.z)
  }

  geometry.deleteAttribute('normal')
  geometry.deleteAttribute('uv')
  const merged = mergeVertices(geometry)
  merged.computeVertexNormals()
  geometry.dispose()

  return merged
}

/** 角の近くの頂点を、半径 `EDGE_RADIUS` の丸みに寄せる（面の平らな部分はそのまま）。 */
function roundCorner(position: Vector3, inner: number): void {
  const outside = [0, 1, 2].map((axis) => Math.abs(position.getComponent(axis)) > inner)
  const count = outside.filter(Boolean).length
  if (count < 2) {
    return
  }

  const core = new Vector3(
    Math.sign(position.x) * inner,
    Math.sign(position.y) * inner,
    Math.sign(position.z) * inner,
  )
  const addition = new Vector3().subVectors(position, core)
  for (let axis = 0; axis < 3; axis++) {
    if (!outside[axis]) {
      // 辺の丸め: 外に出ていない軸の方向には丸めない
      addition.setComponent(axis, 0)
    }
  }
  addition.normalize().multiplyScalar(EDGE_RADIUS)
  for (let axis = 0; axis < 3; axis++) {
    if (outside[axis]) {
      position.setComponent(axis, core.getComponent(axis) + addition.getComponent(axis))
    }
  }
}

/**
 * 目に色を付ける内側の板（6枚）。くぼみの底は板より深いので、くぼみの部分だけ板の色が見える。
 * 面ごとにグループを分け、1の目の面だけ材質の番号 0（赤）、ほかは 1（黒）にする。
 */
export function createPipPlatesGeometry(): BufferGeometry {
  const size = DIE_SIZE - 2 * EDGE_RADIUS
  const plates = FACE_AXES.map(({ axis, sign }) => {
    const plate = new PlaneGeometry(size, size)
    // PlaneGeometry は z 軸を向いているので、面の軸に向け直す
    if (axis === 'x') {
      plate.rotateY(Math.PI / 2)
    } else if (axis === 'y') {
      plate.rotateX(Math.PI / 2)
    }
    plate.translate(
      axis === 'x' ? sign * INNER_PLANE_OFFSET : 0,
      axis === 'y' ? sign * INNER_PLANE_OFFSET : 0,
      axis === 'z' ? sign * INNER_PLANE_OFFSET : 0,
    )

    return plate
  })
  const geometry = mergeGeometries(plates, true)
  for (const plate of plates) {
    plate.dispose()
  }
  geometry.groups.forEach((group, index) => {
    group.materialIndex = FACE_AXES[index]!.face === DieFace.of(1) ? 0 : 1
  })

  return geometry
}
