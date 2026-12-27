import type { DecodedTrajectory, TrajectoryCollision } from '../../application/ports/Trajectory'
import type { DieFace } from '../../domain/shared/DieFace'
import { topFaceOf } from '../trajectory/geometry'
import { faceRotationOf } from './faceRotation'
import { multiply, slerp } from './quaternion'

/** これより近い2点は、同じ点とみなす（補間の分母が0にならないように）。 */
const EPSILON = 1e-6

/**
 * デコードした軌跡から、経過時間ごとの姿勢を求める（09 の5章）。描画のライブラリに依存しない。
 *
 * - 描画はデータの時刻ではなく経過時間に合わせる。描画が追いつかなければ、その時刻のデータまで飛ばすことになる
 * - 位置は前後2つずつ（計4フレーム）を使う centripetal Catmull-Rom 補間、姿勢は球面線形補間（slerp）
 * - 衝突の前後は向きが急に変わり、曲線の補間だと床にめり込んで見えることがあるので、線形補間にする
 * - 姿勢には面の回転を足して、見せる出目にする（P-1）
 *
 * 補間の方法は PoC で 30Hz の見た目を確かめて決める（09 の5章）。
 */
export class TrajectorySampler {
  readonly diceCount: number
  readonly durationMs: number
  private readonly trajectory: DecodedTrajectory
  /** ダイスごとの面の回転 (x, y, z, w)。 */
  private readonly faceRotations: Float64Array
  /** ダイスごと・区間（フレーム i から i + 1）ごとに、線形補間にするか。 */
  private readonly linearSegments: Uint8Array
  private readonly rotation = new Float64Array(4)

  constructor(trajectory: DecodedTrajectory, faces: readonly DieFace[]) {
    const diceCount = trajectory.header.diceCount
    if (faces.length !== diceCount) {
      throw new RangeError(`出目の数がダイス数と違う: ${faces.length}（ダイス ${diceCount} 個）`)
    }

    this.trajectory = trajectory
    this.diceCount = diceCount
    this.durationMs = trajectory.durationMs
    this.faceRotations = new Float64Array(diceCount * 4)
    faces.forEach((face, die) =>
      this.faceRotations.set(faceRotationOf(trajectory.naturalFaces[die]!, face), die * 4),
    )
    this.linearSegments = linearSegmentsOf(trajectory)
  }

  /**
   * 経過時間 `timeMs` の位置と姿勢（面の回転を足した後）を書き込む。
   * 範囲の外の時刻は、最初か最後のフレームにする。
   */
  sample(timeMs: number, positions: Float32Array, rotations: Float32Array): void {
    const { frameRate, frameCount } = this.trajectory
    const frame = Math.min(Math.max((timeMs * frameRate) / 1000, 0), frameCount - 1)
    const index = Math.min(Math.floor(frame), frameCount - 1)
    const next = Math.min(index + 1, frameCount - 1)
    const t = frame - index

    for (let die = 0; die < this.diceCount; die++) {
      this.samplePosition(die, index, next, t, positions)
      this.sampleRotation(die, index, next, t, rotations)
    }
  }

  /** `sample` で書き込んだ姿勢で、上を向いている面（合計カードに使う）。 */
  static topFaces(rotations: Float32Array): DieFace[] {
    return Array.from({ length: rotations.length / 4 }, (_, die) => {
      const offset = die * 4

      return topFaceOf(
        rotations[offset]!,
        rotations[offset + 1]!,
        rotations[offset + 2]!,
        rotations[offset + 3]!,
      ).face
    })
  }

  /** 経過時間が `fromMs` を過ぎてから `toMs` まで（`toMs` を含む）に起きた衝突（効果音に使う）。 */
  collisionsBetween(fromMs: number, toMs: number): TrajectoryCollision[] {
    return this.trajectory.collisions.filter(
      (collision) => collision.timeMs > fromMs && collision.timeMs <= toMs,
    )
  }

  private samplePosition(
    die: number,
    index: number,
    next: number,
    t: number,
    out: Float32Array,
  ): void {
    const { positions, frameCount } = this.trajectory
    const at = (frame: number) => (frame * this.diceCount + die) * 3
    const outOffset = die * 3

    if (index === next || t === 0) {
      out.set(positions.subarray(at(index), at(index) + 3), outOffset)
      return
    }
    if (this.linearSegments[die * frameCount + index] === 1) {
      for (let axis = 0; axis < 3; axis++) {
        const a = positions[at(index) + axis]!
        out[outOffset + axis] = a + (positions[at(next) + axis]! - a) * t
      }
      return
    }

    const p1 = point(positions, at(index))
    const p2 = point(positions, at(next))
    // 端では、前後の点の代わりに、区間を折り返した点を使う（同じ点が重なると補間できないため）
    let p0 = index > 0 ? point(positions, at(index - 1)) : reflect(p1, p2)
    let p3 = next + 1 < frameCount ? point(positions, at(next + 1)) : reflect(p2, p1)
    if (distance(p1, p2) < EPSILON) {
      out.set(p1, outOffset)
      return
    }
    if (distance(p0, p1) < EPSILON) {
      p0 = reflect(p1, p2)
    }
    if (distance(p2, p3) < EPSILON) {
      p3 = reflect(p2, p1)
    }
    centripetalCatmullRom(p0, p1, p2, p3, t, out, outOffset)
  }

  private sampleRotation(
    die: number,
    index: number,
    next: number,
    t: number,
    out: Float32Array,
  ): void {
    const { rotations } = this.trajectory
    const at = (frame: number) => (frame * this.diceCount + die) * 4

    slerp(rotations, at(index), rotations, at(next), t, this.rotation, 0)
    // 物理の姿勢に、ダイス自身の軸まわりの面の回転を足す（右から掛ける）
    multiply(this.rotation, 0, this.faceRotations, die * 4, out, die * 4)
  }
}

type Point = [number, number, number]

function point(values: Float32Array, offset: number): Point {
  return [values[offset]!, values[offset + 1]!, values[offset + 2]!]
}

/** `origin` を中心に `other` を折り返した点（2 × origin − other）。 */
function reflect(origin: Point, other: Point): Point {
  return [2 * origin[0] - other[0], 2 * origin[1] - other[1], 2 * origin[2] - other[2]]
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/**
 * centripetal Catmull-Rom 補間（α = 0.5。行き過ぎや自己交差が少ない）。p1 から p2 までの区間の、割合 t の点。
 * Barry と Goldman のピラミッド形式で求める。
 */
function centripetalCatmullRom(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  t: number,
  out: Float32Array,
  outOffset: number,
): void {
  const t0 = 0
  const t1 = t0 + Math.sqrt(distance(p0, p1))
  const t2 = t1 + Math.sqrt(distance(p1, p2))
  const t3 = t2 + Math.sqrt(distance(p2, p3))
  const u = t1 + (t2 - t1) * t

  for (let axis = 0; axis < 3; axis++) {
    const a1 = ((t1 - u) / (t1 - t0)) * p0[axis]! + ((u - t0) / (t1 - t0)) * p1[axis]!
    const a2 = ((t2 - u) / (t2 - t1)) * p1[axis]! + ((u - t1) / (t2 - t1)) * p2[axis]!
    const a3 = ((t3 - u) / (t3 - t2)) * p2[axis]! + ((u - t2) / (t3 - t2)) * p3[axis]!
    const b1 = ((t2 - u) / (t2 - t0)) * a1 + ((u - t0) / (t2 - t0)) * a2
    const b2 = ((t3 - u) / (t3 - t1)) * a2 + ((u - t1) / (t3 - t1)) * a3
    out[outOffset + axis] = ((t2 - u) / (t2 - t1)) * b1 + ((u - t1) / (t2 - t1)) * b2
  }
}

/**
 * 線形補間にする区間。区間 i（フレーム i から i + 1）の Catmull-Rom 補間は、フレーム i − 1 から i + 2 を使うので、
 * その範囲に衝突があれば線形補間にする。
 */
function linearSegmentsOf(trajectory: DecodedTrajectory): Uint8Array {
  const { frameRate, frameCount, collisions } = trajectory
  const segments = new Uint8Array(trajectory.header.diceCount * frameCount)

  for (const collision of collisions) {
    const frame = (collision.timeMs * frameRate) / 1000
    const first = Math.max(0, Math.ceil(frame) - 2)
    const last = Math.min(frameCount - 1, Math.floor(frame) + 1)
    for (let segment = first; segment <= last; segment++) {
      segments[collision.dieIndex * frameCount + segment] = 1
    }
  }

  return segments
}
