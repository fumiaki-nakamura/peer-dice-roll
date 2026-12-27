import type {
  CollisionTarget,
  DecodedTrajectory,
  SimulationResult,
  TrajectoryCollision,
  TrajectoryDecoder,
  TrajectoryHeader,
  TrajectoryHeaders,
} from '../../application/ports/Trajectory'
import { AnimationSeed } from '../../domain/shared/AnimationSeed'
import { DiceCount } from '../../domain/shared/DiceCount'
import { DieFace } from '../../domain/shared/DieFace'
import { DomainError } from '../../domain/shared/DomainError'
import { FormatVersion } from '../../domain/shared/FormatVersion'
import { HostSessionId } from '../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../domain/shared/TrajectoryId'
import type { TrajectoryRef } from '../../domain/shared/TrajectoryRef'
import { BitReader, BitWriter } from './bitStream'

/*
 * 軌跡コーデック（09 の2章）。記録した軌跡を、間引いて量子化したバイナリにし、元に戻す。
 * ホストの Worker でエンコードし、全端末（ホストも）が同じバイナリをデコードして再生する（I-2）。
 *
 * すべてリトルエンディアン。n はダイス数。
 *
 *   [0]      形式の版 u8            ┐ この4項目は、どの版でも同じ位置に置く
 *   [1..4]   ホストセッション ID u32 │ （版が違うバイナリでも、版の違いを判別できるように）
 *   [5..8]   軌跡 ID u32（0 は未記入）│
 *   [9]      ダイス数 u8            ┘
 *   [10]     記録のフレームレート u8
 *   [11..12] フレーム数 u16
 *   [13..16] 位置の倍率 f32
 *   [17]     位置の1成分のビット数 u8
 *   [18]     姿勢の1成分のビット数 u8
 *   [19..22] 演出シード u32
 *   [23..24] 衝突イベントの数 u16
 *   [25..]   自然な出目 u8 × n
 *            ダイスごとの「最後に動いたフレーム」u16 × n
 *            フレーム（ビット単位で詰める。最後はバイトの境目まで0で埋める）
 *            衝突イベント 8 byte × 件数
 *
 * フレームは、フレームの順・ダイスの順に、そのダイスの「最後に動いたフレーム」までだけを入れる（Q-44）。
 * 1件は、位置（符号付き。倍率を掛けて丸めた整数 × 3）と、姿勢（smallest-three: 絶対値が最大の成分の番号 2bit と、
 * 残り3成分）。最後に動いたフレームより後は、そのフレームの姿勢のまま。
 *
 * 衝突イベントは、時刻 u16（ミリ秒）・ダイスの番号 u8・相手 u8（0: 床、1: 壁、2: ダイス）・
 * 衝突の速さ u16・角速度 u16（どちらも 1/100 単位の固定小数点。上限で頭打ち）。
 *
 * 倍率・ビット数・フレームレートはヘッダーから読むので、値を調整しても版を上げなくてよい。
 * 公開した後は、形式・物理パラメータ・トレイの形状を変えたら、版を上げる（違う版の端末どうしはつながない。Q-37）。
 * 公開するまでは、変えても1のままにする（08 の Q-57）。
 */

/** この形式の、データ形式の版（初版は1。08 の Q-57）。 */
export const TRAJECTORY_FORMAT_VERSION = FormatVersion.of(1)

/** 量子化の倍率とビット数。 */
export type Quantization = {
  /** 位置の倍率（量子化した整数 ÷ 倍率 = 元の値）。f32 で持つ。 */
  readonly positionScale: number
  /** 位置の1成分のビット数（符号付き）。 */
  readonly positionBits: number
  /** 姿勢の1成分のビット数（smallest-three の残り3成分）。 */
  readonly rotationBits: number
}

/**
 * 叩き台の値（09 の2章）。位置は解像度 約0.00025・範囲 ±8（トレイは半径4・高さ7）。
 * 実際の軌跡のデータを見て、誤差が目立たない範囲で下げる。
 */
export const DEFAULT_QUANTIZATION: Quantization = Object.freeze({
  positionScale: 4096,
  positionBits: 16,
  rotationBits: 15,
})

/** エンコードする前の、記録した軌跡（記録のフレームレートに間引いたもの）。 */
export type TrajectoryRecording = {
  readonly diceCount: DiceCount
  /** 記録のフレームレート（Hz）。 */
  readonly frameRate: number
  readonly seed: AnimationSeed
  readonly naturalFaces: readonly DieFace[]
  /** 位置 (x, y, z)。フレームごとに、ダイスの順に並べる（長さ = フレーム数 × ダイス数 × 3）。 */
  readonly positions: ArrayLike<number>
  /** 姿勢の四元数 (x, y, z, w)。並びは位置と同じ。長さが1でなくてもよい（正規化してから量子化する）。 */
  readonly rotations: ArrayLike<number>
  readonly collisions: readonly TrajectoryCollision[]
}

const OFFSET = {
  formatVersion: 0,
  hostSessionId: 1,
  trajectoryId: 5,
  diceCount: 9,
  frameRate: 10,
  frameCount: 11,
  positionScale: 13,
  positionBits: 17,
  rotationBits: 18,
  seed: 19,
  collisionCount: 23,
} as const

/** どの版でも同じ位置にある項目（版・ホストセッション ID・軌跡 ID・ダイス数）の長さ。 */
const PREFIX_LENGTH = 10
const FIXED_HEADER_LENGTH = 25
const COLLISION_LENGTH = 8
const UINT16_MAX = 0xffff

const MIN_FRAME_RATE = 1
const MAX_FRAME_RATE = 120
const MIN_BITS = 2
const MAX_BITS = 24
/** 姿勢の最大の成分の番号のビット数。 */
const ROTATION_INDEX_BITS = 2
/** 衝突の速さ・角速度の固定小数点の倍率。 */
const VELOCITY_SCALE = 100

const COLLISION_TARGETS: readonly CollisionTarget[] = ['floor', 'wall', 'die']

/** 最初のフレームから最後のフレームまでの時間（ミリ秒）。 */
export function trajectoryDurationMs(frameCount: number, frameRate: number): number {
  return Math.round(((frameCount - 1) * 1000) / frameRate)
}

/** ヘッダーから読んだ、フレームと衝突イベントの置き場所。 */
type Layout = {
  readonly header: TrajectoryHeader
  readonly frameRate: number
  readonly frameCount: number
  readonly quantization: Quantization
  readonly seed: AnimationSeed
  readonly naturalFaces: readonly DieFace[]
  readonly lastMovingFrames: readonly number[]
  readonly framesOffset: number
  readonly framesByteLength: number
  readonly collisionsOffset: number
  readonly collisionCount: number
}

/** 軌跡コーデック。軌跡のヘッダーの読み書きと、デコードを兼ねる。 */
export class TrajectoryCodec implements TrajectoryHeaders, TrajectoryDecoder {
  readonly formatVersion: FormatVersion
  readonly quantization: Quantization

  constructor(
    params: {
      formatVersion?: FormatVersion
      /** エンコードに使う倍率とビット数。デコードはヘッダーの値を使う。 */
      quantization?: Quantization
    } = {},
  ) {
    const quantization = params.quantization ?? DEFAULT_QUANTIZATION
    const positionScale = Math.fround(quantization.positionScale)
    if (!isValidQuantization({ ...quantization, positionScale })) {
      throw new RangeError(`量子化の値が不正: ${JSON.stringify(quantization)}`)
    }

    this.formatVersion = params.formatVersion ?? TRAJECTORY_FORMAT_VERSION
    this.quantization = Object.freeze({ ...quantization, positionScale })
  }

  /**
   * 記録した軌跡をエンコードする。ホストセッション ID と軌跡 ID は0（未記入）で、プールに入れた後で `stamp` で書く。
   * 値が量子化の範囲に入らない・長さが合わないなど、記録が不正なら `RangeError`。
   */
  encode(recording: TrajectoryRecording): SimulationResult {
    const { diceCount, frameRate, seed, naturalFaces, collisions } = recording
    const { positionScale, positionBits, rotationBits } = this.quantization
    const frameCount = frameCountOf(recording)
    if (naturalFaces.length !== diceCount) {
      throw new RangeError(`自然な出目の数がダイス数と違う: ${naturalFaces.length}`)
    }
    if (!Number.isInteger(frameRate) || frameRate < MIN_FRAME_RATE || frameRate > MAX_FRAME_RATE) {
      throw new RangeError(`フレームレートは ${MIN_FRAME_RATE}〜${MAX_FRAME_RATE}: ${frameRate}`)
    }
    if (collisions.length > UINT16_MAX) {
      throw new RangeError(`衝突イベントが多すぎる: ${collisions.length}`)
    }

    const samples = frameCount * diceCount
    const quantizedPositions = new Int32Array(samples * 3)
    const quantizedRotations = new Int32Array(samples * 4)
    for (let sample = 0; sample < samples; sample++) {
      quantizePosition(recording.positions, sample, positionScale, positionBits, quantizedPositions)
      quantizeRotation(recording.rotations, sample, rotationBits, quantizedRotations)
    }

    const lastMovingFrames = Array.from({ length: diceCount }, (_, die) =>
      lastMovingFrameOf(quantizedPositions, quantizedRotations, die, diceCount, frameCount),
    )
    const headerLength = FIXED_HEADER_LENGTH + diceCount * 3
    const framesByteLength = framesByteLengthOf(lastMovingFrames, this.quantization)
    const sortedCollisions = [...collisions].sort((a, b) => a.timeMs - b.timeMs)
    const buffer = new ArrayBuffer(
      headerLength + framesByteLength + sortedCollisions.length * COLLISION_LENGTH,
    )
    const view = new DataView(buffer)

    view.setUint8(OFFSET.formatVersion, this.formatVersion)
    view.setUint8(OFFSET.diceCount, diceCount)
    view.setUint8(OFFSET.frameRate, frameRate)
    view.setUint16(OFFSET.frameCount, frameCount, true)
    view.setFloat32(OFFSET.positionScale, positionScale, true)
    view.setUint8(OFFSET.positionBits, positionBits)
    view.setUint8(OFFSET.rotationBits, rotationBits)
    view.setUint32(OFFSET.seed, seed, true)
    view.setUint16(OFFSET.collisionCount, sortedCollisions.length, true)
    naturalFaces.forEach((face, die) => view.setUint8(FIXED_HEADER_LENGTH + die, face))
    lastMovingFrames.forEach((frame, die) =>
      view.setUint16(FIXED_HEADER_LENGTH + diceCount + die * 2, frame, true),
    )

    const writer = new BitWriter(new Uint8Array(buffer, headerLength, framesByteLength))
    const positionOffset = 2 ** (positionBits - 1)
    for (let frame = 0; frame < frameCount; frame++) {
      for (let die = 0; die < diceCount; die++) {
        if (frame > lastMovingFrames[die]!) {
          continue
        }
        const sample = frame * diceCount + die
        for (let axis = 0; axis < 3; axis++) {
          writer.write(quantizedPositions[sample * 3 + axis]! + positionOffset, positionBits)
        }
        writer.write(quantizedRotations[sample * 4]!, ROTATION_INDEX_BITS)
        for (let component = 1; component < 4; component++) {
          writer.write(quantizedRotations[sample * 4 + component]!, rotationBits)
        }
      }
    }

    const collisionsOffset = headerLength + framesByteLength
    sortedCollisions.forEach((collision, index) =>
      writeCollision(view, collisionsOffset + index * COLLISION_LENGTH, collision, diceCount),
    )

    return {
      payload: buffer,
      trajectory: {
        formatVersion: this.formatVersion,
        diceCount,
        naturalFaces: [...naturalFaces],
        frameCount,
        durationMs: trajectoryDurationMs(frameCount, frameRate),
        seed,
      },
    }
  }

  read(payload: ArrayBuffer): TrajectoryHeader | null {
    if (payload.byteLength < PREFIX_LENGTH) {
      return null
    }
    const view = new DataView(payload)
    if (view.getUint8(OFFSET.formatVersion) !== this.formatVersion) {
      // ほかの版の形式は知らないので、どの版でも同じ位置にある項目だけを読む
      return orNull(() => readPrefix(view))
    }

    return this.layoutOf(view)?.header ?? null
  }

  stamp(payload: ArrayBuffer, ref: TrajectoryRef): ArrayBuffer {
    if (payload.byteLength < PREFIX_LENGTH) {
      throw new RangeError('軌跡のバイナリが短すぎる')
    }
    const copy = payload.slice(0)
    const view = new DataView(copy)
    view.setUint32(OFFSET.hostSessionId, ref.hostSessionId, true)
    view.setUint32(OFFSET.trajectoryId, ref.trajectoryId, true)

    return copy
  }

  decode(payload: ArrayBuffer): DecodedTrajectory | null {
    const view = new DataView(payload)
    const layout = this.layoutOf(view)
    if (layout === null) {
      return null
    }

    const { header, frameCount, quantization, lastMovingFrames } = layout
    const diceCount = header.diceCount
    const positions = new Float32Array(frameCount * diceCount * 3)
    const rotations = new Float32Array(frameCount * diceCount * 4)
    const reader = new BitReader(
      new Uint8Array(payload, layout.framesOffset, layout.framesByteLength),
    )
    const positionOffset = 2 ** (quantization.positionBits - 1)
    const rotation = new Float64Array(4)

    for (let frame = 0; frame < frameCount; frame++) {
      for (let die = 0; die < diceCount; die++) {
        const sample = frame * diceCount + die
        if (frame > lastMovingFrames[die]!) {
          // 静止した後は、最後に動いたフレームの姿勢のまま
          positions.copyWithin(sample * 3, (sample - diceCount) * 3, (sample - diceCount + 1) * 3)
          rotations.copyWithin(sample * 4, (sample - diceCount) * 4, (sample - diceCount + 1) * 4)
          continue
        }

        for (let axis = 0; axis < 3; axis++) {
          positions[sample * 3 + axis] =
            (reader.read(quantization.positionBits) - positionOffset) / quantization.positionScale
        }
        dequantizeRotation(reader, quantization.rotationBits, rotation)
        if (frame > 0 && dot4(rotation, rotations, (sample - diceCount) * 4) < 0) {
          // q と -q は同じ姿勢。補間で遠回りしないよう、前のフレームの側にそろえる
          for (let component = 0; component < 4; component++) {
            rotation[component] = -rotation[component]!
          }
        }
        rotations.set(rotation, sample * 4)
      }
    }

    const collisions: TrajectoryCollision[] = []
    for (let index = 0; index < layout.collisionCount; index++) {
      const collision = readCollision(
        view,
        layout.collisionsOffset + index * COLLISION_LENGTH,
        diceCount,
      )
      if (collision === null) {
        return null
      }
      collisions.push(collision)
    }

    return {
      header,
      frameRate: layout.frameRate,
      frameCount,
      durationMs: trajectoryDurationMs(frameCount, layout.frameRate),
      naturalFaces: layout.naturalFaces,
      seed: layout.seed,
      positions,
      rotations,
      collisions,
    }
  }

  /** この版の形式としてヘッダーを読み、長さが合っているかを確かめる。合わなければ `null`。 */
  private layoutOf(view: DataView): Layout | null {
    if (
      view.byteLength < FIXED_HEADER_LENGTH ||
      view.getUint8(OFFSET.formatVersion) !== this.formatVersion
    ) {
      return null
    }

    return orNull(() => {
      const header = readPrefix(view)
      const diceCount = header.diceCount
      const frameRate = view.getUint8(OFFSET.frameRate)
      const frameCount = view.getUint16(OFFSET.frameCount, true)
      const quantization: Quantization = {
        positionScale: view.getFloat32(OFFSET.positionScale, true),
        positionBits: view.getUint8(OFFSET.positionBits),
        rotationBits: view.getUint8(OFFSET.rotationBits),
      }
      const collisionCount = view.getUint16(OFFSET.collisionCount, true)
      const headerLength = FIXED_HEADER_LENGTH + diceCount * 3
      if (
        frameRate < MIN_FRAME_RATE ||
        frameRate > MAX_FRAME_RATE ||
        frameCount < 1 ||
        !isValidQuantization(quantization) ||
        view.byteLength < headerLength
      ) {
        return null
      }

      const naturalFaces = Array.from({ length: diceCount }, (_, die) =>
        DieFace.of(view.getUint8(FIXED_HEADER_LENGTH + die)),
      )
      const lastMovingFrames = Array.from({ length: diceCount }, (_, die) =>
        view.getUint16(FIXED_HEADER_LENGTH + diceCount + die * 2, true),
      )
      if (lastMovingFrames.some((frame) => frame >= frameCount)) {
        return null
      }

      const framesByteLength = framesByteLengthOf(lastMovingFrames, quantization)
      const collisionsOffset = headerLength + framesByteLength
      if (view.byteLength !== collisionsOffset + collisionCount * COLLISION_LENGTH) {
        return null
      }

      return {
        header,
        frameRate,
        frameCount,
        quantization,
        seed: AnimationSeed.of(view.getUint32(OFFSET.seed, true)),
        naturalFaces,
        lastMovingFrames,
        framesOffset: headerLength,
        framesByteLength,
        collisionsOffset,
        collisionCount,
      }
    })
  }
}

/** 既定の版と量子化の軌跡コーデック。 */
export const trajectoryCodec = new TrajectoryCodec()

/** 値オブジェクトの検証に通らなければ `null`（ほかの例外はそのまま投げる）。 */
function orNull<T>(read: () => T | null): T | null {
  try {
    return read()
  } catch (error) {
    if (error instanceof DomainError) {
      return null
    }
    throw error
  }
}

/** どの版でも同じ位置にある項目を読む。軌跡 ID が未記入（0）なら値オブジェクトの検証で投げる。 */
function readPrefix(view: DataView): TrajectoryHeader {
  return {
    formatVersion: FormatVersion.of(view.getUint8(OFFSET.formatVersion)),
    hostSessionId: HostSessionId.of(view.getUint32(OFFSET.hostSessionId, true)),
    trajectoryId: TrajectoryId.of(view.getUint32(OFFSET.trajectoryId, true)),
    diceCount: DiceCount.of(view.getUint8(OFFSET.diceCount)),
  }
}

function isValidQuantization(quantization: Quantization): boolean {
  const { positionScale, positionBits, rotationBits } = quantization

  return (
    Number.isFinite(positionScale) &&
    positionScale > 0 &&
    [positionBits, rotationBits].every(
      (bits) => Number.isInteger(bits) && bits >= MIN_BITS && bits <= MAX_BITS,
    )
  )
}

function frameCountOf(recording: TrajectoryRecording): number {
  const { diceCount, positions, rotations } = recording
  const frameCount = positions.length / (diceCount * 3)
  if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > UINT16_MAX) {
    throw new RangeError(`位置の配列の長さが不正: ${positions.length}`)
  }
  if (rotations.length !== frameCount * diceCount * 4) {
    throw new RangeError(`姿勢の配列の長さが位置と合わない: ${rotations.length}`)
  }

  return frameCount
}

/** フレームの部分のバイト数。1件のビット数 × 件数を、バイトの境目まで切り上げる。 */
function framesByteLengthOf(
  lastMovingFrames: readonly number[],
  quantization: Quantization,
): number {
  const recordBits =
    quantization.positionBits * 3 + ROTATION_INDEX_BITS + quantization.rotationBits * 3
  const recordCount = lastMovingFrames.reduce((sum, frame) => sum + frame + 1, 0)

  return Math.ceil((recordCount * recordBits) / 8)
}

function quantizePosition(
  positions: ArrayLike<number>,
  sample: number,
  scale: number,
  bits: number,
  out: Int32Array,
): void {
  const max = 2 ** (bits - 1) - 1
  for (let axis = 0; axis < 3; axis++) {
    const value = positions[sample * 3 + axis]!
    const quantized = Math.round(value * scale)
    if (!Number.isFinite(value) || quantized < -max - 1 || quantized > max) {
      throw new RangeError(`位置が量子化の範囲の外: ${value}`)
    }
    out[sample * 3 + axis] = quantized
  }
}

/**
 * smallest-three で量子化する。絶対値が最大の成分を省き、その番号と残り3成分を持つ。
 * 省いた成分が正になるよう全体の符号をそろえるので（q と -q は同じ姿勢）、残り3成分は ±1/√2 に収まる。
 * `out` には [番号, 成分, 成分, 成分] の順に入れる。
 */
function quantizeRotation(
  rotations: ArrayLike<number>,
  sample: number,
  bits: number,
  out: Int32Array,
): void {
  const base = sample * 4
  const x = rotations[base]!
  const y = rotations[base + 1]!
  const z = rotations[base + 2]!
  const w = rotations[base + 3]!
  const length = Math.hypot(x, y, z, w)
  if (!Number.isFinite(length) || length === 0) {
    throw new RangeError(`姿勢の四元数が不正: ${[x, y, z, w].join(', ')}`)
  }

  const components = [x, y, z, w]
  let largest = 0
  for (let component = 1; component < 4; component++) {
    if (Math.abs(components[component]!) > Math.abs(components[largest]!)) {
      largest = component
    }
  }
  const sign = components[largest]! < 0 ? -1 : 1
  const max = 2 ** bits - 1

  out[base] = largest
  let slot = 1
  for (let component = 0; component < 4; component++) {
    if (component === largest) {
      continue
    }
    const normalized = (sign * components[component]!) / length
    out[base + slot] = Math.min(
      max,
      Math.max(0, Math.round(((normalized * Math.SQRT2 + 1) / 2) * max)),
    )
    slot++
  }
}

/** `quantizeRotation` の逆。正規化した (x, y, z, w) を `out` に入れる。 */
function dequantizeRotation(reader: BitReader, bits: number, out: Float64Array): void {
  const largest = reader.read(ROTATION_INDEX_BITS)
  const max = 2 ** bits - 1
  let sumOfSquares = 0
  for (let component = 0; component < 4; component++) {
    if (component === largest) {
      continue
    }
    const value = ((reader.read(bits) / max) * 2 - 1) * Math.SQRT1_2
    out[component] = value
    sumOfSquares += value * value
  }
  out[largest] = Math.sqrt(Math.max(0, 1 - sumOfSquares))

  const length = Math.hypot(out[0]!, out[1]!, out[2]!, out[3]!)
  for (let component = 0; component < 4; component++) {
    out[component] = out[component]! / length
  }
}

function dot4(a: Float64Array, b: Float32Array, offset: number): number {
  return (
    a[0]! * b[offset]! + a[1]! * b[offset + 1]! + a[2]! * b[offset + 2]! + a[3]! * b[offset + 3]!
  )
}

/**
 * そのダイスが最後に動いたフレーム。それより後のフレームは、量子化した値がすべてこのフレームと同じ。
 * 量子化した値で比べるので、フレームを省いてもデコードの結果は変わらない。
 */
function lastMovingFrameOf(
  positions: Int32Array,
  rotations: Int32Array,
  die: number,
  diceCount: number,
  frameCount: number,
): number {
  const sameAsNext = (frame: number): boolean => {
    const current = frame * diceCount + die
    const next = current + diceCount
    for (let axis = 0; axis < 3; axis++) {
      if (positions[current * 3 + axis] !== positions[next * 3 + axis]) {
        return false
      }
    }
    for (let component = 0; component < 4; component++) {
      if (rotations[current * 4 + component] !== rotations[next * 4 + component]) {
        return false
      }
    }

    return true
  }

  let last = frameCount - 1
  while (last > 0 && sameAsNext(last - 1)) {
    last--
  }

  return last
}

function toFixedPoint(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name}は0以上の有限の値: ${value}`)
  }

  return Math.min(UINT16_MAX, Math.round(value * VELOCITY_SCALE))
}

function writeCollision(
  view: DataView,
  offset: number,
  collision: TrajectoryCollision,
  diceCount: number,
): void {
  const timeMs = Math.round(collision.timeMs)
  if (!(timeMs >= 0 && timeMs <= UINT16_MAX)) {
    throw new RangeError(`衝突の時刻が範囲の外: ${collision.timeMs}`)
  }
  if (
    !Number.isInteger(collision.dieIndex) ||
    collision.dieIndex < 0 ||
    collision.dieIndex >= diceCount
  ) {
    throw new RangeError(`衝突したダイスの番号が範囲の外: ${collision.dieIndex}`)
  }

  view.setUint16(offset, timeMs, true)
  view.setUint8(offset + 2, collision.dieIndex)
  view.setUint8(offset + 3, COLLISION_TARGETS.indexOf(collision.target))
  view.setUint16(offset + 4, toFixedPoint('衝突の速さ', collision.impactVelocity), true)
  view.setUint16(offset + 6, toFixedPoint('角速度', collision.angularVelocity), true)
}

function readCollision(
  view: DataView,
  offset: number,
  diceCount: number,
): TrajectoryCollision | null {
  const dieIndex = view.getUint8(offset + 2)
  const target = COLLISION_TARGETS[view.getUint8(offset + 3)]
  if (dieIndex >= diceCount || target === undefined) {
    return null
  }

  return {
    timeMs: view.getUint16(offset, true),
    dieIndex,
    target,
    impactVelocity: view.getUint16(offset + 4, true) / VELOCITY_SCALE,
    angularVelocity: view.getUint16(offset + 6, true) / VELOCITY_SCALE,
  }
}
