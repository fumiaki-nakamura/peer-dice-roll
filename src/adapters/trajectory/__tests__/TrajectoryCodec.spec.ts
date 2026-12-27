import { describe, expect, it } from 'vitest'
import type { DecodedTrajectory, TrajectoryCollision } from '../../../application/ports/Trajectory'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { DieFace } from '../../../domain/shared/DieFace'
import { FormatVersion } from '../../../domain/shared/FormatVersion'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import { PLACEHOLDER_FORMAT_VERSION } from '../PlaceholderTrajectory'
import {
  TRAJECTORY_FORMAT_VERSION,
  TrajectoryCodec,
  type TrajectoryRecording,
  trajectoryCodec,
} from '../TrajectoryCodec'

const REF = { hostSessionId: HostSessionId.of(0xdeadbeef), trajectoryId: TrajectoryId.of(7) }

/** 決まった列を返す乱数（[0, 1)）。 */
function randomOf(seed: number): () => number {
  let state = seed >>> 0

  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0

    return state / 2 ** 32
  }
}

/**
 * でたらめに動く軌跡。`restFrames` を渡すと、各ダイスはそのフレームより後は動かない。
 */
function recordingOf(params: {
  diceCount: number
  frameCount: number
  frameRate?: number
  restFrames?: readonly number[]
  collisions?: readonly TrajectoryCollision[]
  seed?: number
}): TrajectoryRecording & { positions: Float32Array; rotations: Float32Array } {
  const { diceCount, frameCount } = params
  const random = randomOf(params.seed ?? 1)
  const positions = new Float32Array(frameCount * diceCount * 3)
  const rotations = new Float32Array(frameCount * diceCount * 4)

  for (let frame = 0; frame < frameCount; frame++) {
    for (let die = 0; die < diceCount; die++) {
      const sample = frame * diceCount + die
      if (frame > (params.restFrames?.[die] ?? frameCount)) {
        positions.copyWithin(sample * 3, (sample - diceCount) * 3, (sample - diceCount + 1) * 3)
        rotations.copyWithin(sample * 4, (sample - diceCount) * 4, (sample - diceCount + 1) * 4)
        continue
      }
      positions.set([random() * 8 - 4, random() * 7, random() * 8 - 4], sample * 3)
      // 長さが1でなくてもよい（コーデックが正規化する）
      rotations.set(
        [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1, random() * 2 - 1],
        sample * 4,
      )
    }
  }

  return {
    diceCount: DiceCount.of(diceCount),
    frameRate: params.frameRate ?? 60,
    seed: AnimationSeed.of(params.seed ?? 1),
    naturalFaces: Array.from({ length: diceCount }, (_, die) => DieFace.of((die % 6) + 1)),
    positions,
    rotations,
    collisions: params.collisions ?? [],
  }
}

function encodeAndDecode(
  recording: TrajectoryRecording,
  codec: TrajectoryCodec = trajectoryCodec,
): DecodedTrajectory {
  const decoded = trajectoryCodec.decode(codec.stamp(codec.encode(recording).payload, REF))
  if (decoded === null) {
    throw new Error('デコードできなかった')
  }

  return decoded
}

/** 2つの四元数の表す姿勢の角度の差（度）。 */
function angleBetween(
  a: ArrayLike<number>,
  aOffset: number,
  b: ArrayLike<number>,
  bOffset: number,
) {
  let dot = 0
  let aLength = 0
  for (let component = 0; component < 4; component++) {
    dot += a[aOffset + component]! * b[bOffset + component]!
    aLength += a[aOffset + component]! ** 2
  }

  return (2 * Math.acos(Math.min(1, Math.abs(dot) / Math.sqrt(aLength))) * 180) / Math.PI
}

function maxErrors(recording: TrajectoryRecording, decoded: DecodedTrajectory) {
  let position = 0
  let angle = 0
  for (let index = 0; index < recording.positions.length; index++) {
    position = Math.max(position, Math.abs(recording.positions[index]! - decoded.positions[index]!))
  }
  for (let offset = 0; offset < recording.rotations.length; offset += 4) {
    angle = Math.max(angle, angleBetween(recording.rotations, offset, decoded.rotations, offset))
  }

  return { position, angle }
}

/** バイナリの複製を書き換える。 */
function mutated(payload: ArrayBuffer, change: (view: DataView) => void): ArrayBuffer {
  const copy = payload.slice(0)
  change(new DataView(copy))

  return copy
}

describe('TrajectoryCodec', () => {
  describe('エンコードとデコード', () => {
    it('位置の誤差は 0.00025、姿勢の角度の誤差は 0.2° 以内に収まる', () => {
      const recording = recordingOf({ diceCount: 10, frameCount: 120 })

      const errors = maxErrors(recording, encodeAndDecode(recording))

      expect(errors.position).toBeLessThanOrEqual(0.00025)
      expect(errors.angle).toBeLessThan(0.2)
    })

    it('ヘッダーの項目と、プールに入れるメタ情報', () => {
      const recording = recordingOf({ diceCount: 3, frameCount: 181, frameRate: 60, seed: 99 })

      const result = trajectoryCodec.encode(recording)
      const decoded = trajectoryCodec.decode(trajectoryCodec.stamp(result.payload, REF))

      expect(result.trajectory).toEqual({
        formatVersion: TRAJECTORY_FORMAT_VERSION,
        diceCount: 3,
        naturalFaces: [1, 2, 3],
        frameCount: 181,
        durationMs: 3000,
        seed: 99,
      })
      expect(decoded).toMatchObject({
        header: { formatVersion: TRAJECTORY_FORMAT_VERSION, ...REF, diceCount: 3 },
        frameRate: 60,
        frameCount: 181,
        durationMs: 3000,
        naturalFaces: [1, 2, 3],
        seed: 99,
      })
      expect(decoded?.positions).toHaveLength(181 * 3 * 3)
      expect(decoded?.rotations).toHaveLength(181 * 3 * 4)
    })

    it('姿勢は長さ1にして返す', () => {
      const decoded = encodeAndDecode(recordingOf({ diceCount: 2, frameCount: 30 }))

      for (let offset = 0; offset < decoded.rotations.length; offset += 4) {
        const length = Math.hypot(...decoded.rotations.subarray(offset, offset + 4))
        expect(length).toBeCloseTo(1, 6)
      }
    })

    it('同じ記録からは、同じバイナリができる', () => {
      const a = trajectoryCodec.encode(recordingOf({ diceCount: 4, frameCount: 50 })).payload
      const b = trajectoryCodec.encode(recordingOf({ diceCount: 4, frameCount: 50 })).payload

      expect(new Uint8Array(a)).toEqual(new Uint8Array(b))
    })

    it('1回転しても、前のフレームとの内積が負にならないよう符号をそろえる（補間で遠回りしない）', () => {
      const frameCount = 73
      const positions = new Float32Array(frameCount * 3)
      const rotations = new Float32Array(frameCount * 4)
      for (let frame = 0; frame < frameCount; frame++) {
        // y 軸まわりに 5° ずつ、1回転（w は途中で負になり、smallest-three では符号が反転する）
        const half = (frame * 5 * Math.PI) / 180 / 2
        rotations.set([0, Math.sin(half), 0, Math.cos(half)], frame * 4)
      }

      const decoded = encodeAndDecode({
        ...recordingOf({ diceCount: 1, frameCount }),
        positions,
        rotations,
      })

      for (let frame = 1; frame < frameCount; frame++) {
        let dot = 0
        for (let component = 0; component < 4; component++) {
          dot +=
            decoded.rotations[frame * 4 + component]! *
            decoded.rotations[(frame - 1) * 4 + component]!
        }
        expect(dot).toBeGreaterThan(0)
      }
    })

    it('量子化の値を変えても、ヘッダーの値で戻せる（版を上げなくてよい）', () => {
      const coarse = new TrajectoryCodec({
        quantization: { positionScale: 256, positionBits: 12, rotationBits: 10 },
      })
      const recording = recordingOf({ diceCount: 2, frameCount: 60 })

      const fine = trajectoryCodec.encode(recording).payload
      const small = coarse.encode(recording).payload
      const errors = maxErrors(recording, encodeAndDecode(recording, coarse))

      expect(small.byteLength).toBeLessThan(fine.byteLength)
      expect(errors.position).toBeLessThanOrEqual(1 / 512 + 1e-6)
      expect(errors.angle).toBeLessThan(1)
    })
  })

  describe('静止したダイスのフレームを省く（Q-44）', () => {
    it('最後に動いたフレームまでだけを入れ、その後は最後の姿勢で埋める', () => {
      const moving = recordingOf({ diceCount: 2, frameCount: 10 })
      const resting = recordingOf({ diceCount: 2, frameCount: 10, restFrames: [3, 9] })

      const payload = trajectoryCodec.encode(resting).payload
      const decoded = encodeAndDecode(resting)

      // 1件は 16 × 3 + 2 + 15 × 3 = 95 bit。動いているときは 10 + 10 件、片方が止まると 4 + 10 件
      const header = 25 + 2 * 3
      expect(trajectoryCodec.encode(moving).payload.byteLength).toBe(
        header + Math.ceil((20 * 95) / 8),
      )
      expect(payload.byteLength).toBe(header + Math.ceil((14 * 95) / 8))
      expect(maxErrors(resting, decoded).position).toBeLessThanOrEqual(0.00025)
      for (let frame = 4; frame < 10; frame++) {
        const sample = frame * 2
        expect(decoded.positions.subarray(sample * 3, sample * 3 + 3)).toEqual(
          decoded.positions.subarray(3 * 2 * 3, 3 * 2 * 3 + 3),
        )
        expect(decoded.rotations.subarray(sample * 4, sample * 4 + 4)).toEqual(
          decoded.rotations.subarray(3 * 2 * 4, 3 * 2 * 4 + 4),
        )
      }
    })

    it('最初から動かないダイスは、最初のフレームだけを入れる', () => {
      const recording = recordingOf({ diceCount: 1, frameCount: 30, restFrames: [0] })

      expect(trajectoryCodec.encode(recording).payload.byteLength).toBe(25 + 3 + Math.ceil(95 / 8))
      expect(maxErrors(recording, encodeAndDecode(recording)).position).toBeLessThanOrEqual(0.00025)
    })
  })

  describe('衝突イベント', () => {
    it('時刻の順に並べ、1/100 の単位で戻す。上限を超える値は頭打ち', () => {
      const collisions: TrajectoryCollision[] = [
        { timeMs: 800, dieIndex: 1, target: 'die', impactVelocity: 1.234, angularVelocity: 5.678 },
        { timeMs: 120.4, dieIndex: 0, target: 'floor', impactVelocity: 9.5, angularVelocity: 0 },
        { timeMs: 450, dieIndex: 1, target: 'wall', impactVelocity: 1000, angularVelocity: 3 },
      ]

      const decoded = encodeAndDecode(recordingOf({ diceCount: 2, frameCount: 61, collisions }))

      expect(decoded.collisions).toEqual([
        { timeMs: 120, dieIndex: 0, target: 'floor', impactVelocity: 9.5, angularVelocity: 0 },
        { timeMs: 450, dieIndex: 1, target: 'wall', impactVelocity: 655.35, angularVelocity: 3 },
        { timeMs: 800, dieIndex: 1, target: 'die', impactVelocity: 1.23, angularVelocity: 5.68 },
      ])
    })
  })

  describe('ヘッダーの読み書き', () => {
    const payload = trajectoryCodec.encode(recordingOf({ diceCount: 2, frameCount: 10 })).payload

    it('軌跡 ID を書き込む前は読めない。書き込んだ複製は読め、元のバイナリは変わらない', () => {
      expect(trajectoryCodec.read(payload)).toBeNull()

      const stamped = trajectoryCodec.stamp(payload, REF)

      expect(trajectoryCodec.read(stamped)).toEqual({
        formatVersion: TRAJECTORY_FORMAT_VERSION,
        ...REF,
        diceCount: 2,
      })
      expect(trajectoryCodec.read(payload)).toBeNull()
    })

    it('版が違うバイナリは、どの版でも同じ位置にある項目だけを読む（テスト用の形式も読める）', () => {
      // 初版は1（08 の Q-57）。テスト用の形式の版とは重ならない
      expect(TRAJECTORY_FORMAT_VERSION).toBe(1)
      expect(PLACEHOLDER_FORMAT_VERSION).not.toBe(TRAJECTORY_FORMAT_VERSION)

      const placeholder = new Uint8Array(14)
      const view = new DataView(placeholder.buffer)
      view.setUint8(0, PLACEHOLDER_FORMAT_VERSION)
      view.setUint32(1, 42, true)
      view.setUint32(5, 3, true)
      view.setUint8(9, 4)

      expect(trajectoryCodec.read(placeholder.buffer)).toEqual({
        formatVersion: PLACEHOLDER_FORMAT_VERSION,
        hostSessionId: 42,
        trajectoryId: 3,
        diceCount: 4,
      })
      expect(trajectoryCodec.decode(placeholder.buffer)).toBeNull()
    })

    it('短すぎる・長さの合わないバイナリは読めない', () => {
      const stamped = trajectoryCodec.stamp(payload, REF)

      expect(trajectoryCodec.read(new ArrayBuffer(5))).toBeNull()
      expect(trajectoryCodec.read(stamped.slice(0, stamped.byteLength - 1))).toBeNull()
      expect(() => trajectoryCodec.stamp(new ArrayBuffer(5), REF)).toThrow(RangeError)
    })
  })

  describe('壊れたバイナリを拒否する', () => {
    const stamped = trajectoryCodec.stamp(
      trajectoryCodec.encode(
        recordingOf({
          diceCount: 2,
          frameCount: 10,
          restFrames: [9, 5],
          collisions: [
            { timeMs: 10, dieIndex: 1, target: 'floor', impactVelocity: 1, angularVelocity: 1 },
          ],
        }),
      ).payload,
      REF,
    )
    const collisionOffset = stamped.byteLength - 8

    it('壊していなければデコードできる', () => {
      expect(trajectoryCodec.decode(stamped)).not.toBeNull()
    })

    it.each<[string, (view: DataView) => void]>([
      ['版が違う', (view) => view.setUint8(0, 3)],
      ['軌跡 ID が未記入', (view) => view.setUint32(5, 0, true)],
      ['ダイス数が0', (view) => view.setUint8(9, 0)],
      ['ダイス数が増えた（長さが合わない）', (view) => view.setUint8(9, 3)],
      ['フレームレートが0', (view) => view.setUint8(10, 0)],
      ['フレームレートが121', (view) => view.setUint8(10, 121)],
      ['フレーム数が0', (view) => view.setUint16(11, 0, true)],
      ['位置の倍率が0', (view) => view.setFloat32(13, 0, true)],
      ['位置の倍率が NaN', (view) => view.setFloat32(13, Number.NaN, true)],
      ['位置のビット数が25', (view) => view.setUint8(17, 25)],
      ['姿勢のビット数が1', (view) => view.setUint8(18, 1)],
      ['演出シードが0', (view) => view.setUint32(19, 0, true)],
      ['衝突イベントの数が合わない', (view) => view.setUint16(23, 2, true)],
      ['自然な出目が7', (view) => view.setUint8(25, 7)],
      ['最後に動いたフレームがフレーム数以上', (view) => view.setUint16(27, 10, true)],
      ['最後に動いたフレームが変わった（長さが合わない）', (view) => view.setUint16(29, 9, true)],
      ['衝突したダイスの番号が範囲の外', (view) => view.setUint8(collisionOffset + 2, 2)],
      ['衝突の相手が不明', (view) => view.setUint8(collisionOffset + 3, 3)],
    ])('%s', (_, change) => {
      expect(trajectoryCodec.decode(mutated(stamped, change))).toBeNull()
    })

    it('1バイト足りない・余る', () => {
      const longer = new Uint8Array(stamped.byteLength + 1)
      longer.set(new Uint8Array(stamped))

      expect(trajectoryCodec.decode(stamped.slice(0, stamped.byteLength - 1))).toBeNull()
      expect(trajectoryCodec.decode(longer.buffer)).toBeNull()
    })
  })

  describe('不正な記録はエンコードしない', () => {
    const valid = recordingOf({ diceCount: 2, frameCount: 4 })

    it.each<[string, Partial<TrajectoryRecording>]>([
      [
        '位置が範囲（±8）の外',
        { positions: valid.positions.map((value, index) => (index === 4 ? 8 : value)) },
      ],
      [
        '位置が NaN',
        { positions: valid.positions.map((value, index) => (index === 0 ? Number.NaN : value)) },
      ],
      ['位置の長さがダイス数と合わない', { positions: valid.positions.subarray(1) }],
      ['姿勢の長さが位置と合わない', { rotations: valid.rotations.subarray(4) }],
      ['フレームがない', { positions: new Float32Array(0), rotations: new Float32Array(0) }],
      ['姿勢が0', { rotations: valid.rotations.map((value, index) => (index < 4 ? 0 : value)) }],
      ['自然な出目の数がダイス数と違う', { naturalFaces: [DieFace.of(1)] }],
      ['フレームレートが0', { frameRate: 0 }],
      ['フレームレートが121', { frameRate: 121 }],
      [
        '衝突したダイスの番号が範囲の外',
        {
          collisions: [
            { timeMs: 0, dieIndex: 2, target: 'die', impactVelocity: 1, angularVelocity: 1 },
          ],
        },
      ],
      [
        '衝突の時刻が範囲の外',
        {
          collisions: [
            { timeMs: 70_000, dieIndex: 0, target: 'die', impactVelocity: 1, angularVelocity: 1 },
          ],
        },
      ],
      [
        '衝突の速さが負',
        {
          collisions: [
            { timeMs: 0, dieIndex: 0, target: 'die', impactVelocity: -1, angularVelocity: 1 },
          ],
        },
      ],
    ])('%s', (_, change) => {
      expect(() => trajectoryCodec.encode({ ...valid, ...change })).toThrow(RangeError)
    })

    it('量子化の値が不正なコーデックは作れない', () => {
      expect(
        () =>
          new TrajectoryCodec({
            quantization: { positionScale: 0, positionBits: 16, rotationBits: 15 },
          }),
      ).toThrow(RangeError)
      expect(
        () =>
          new TrajectoryCodec({
            quantization: { positionScale: 4096, positionBits: 25, rotationBits: 15 },
          }),
      ).toThrow(RangeError)
    })

    it('版を指定したコーデックは、その版だけをデコードする', () => {
      const other = new TrajectoryCodec({ formatVersion: FormatVersion.of(9) })
      const payload = other.stamp(other.encode(valid).payload, REF)

      expect(other.decode(payload)?.header.formatVersion).toBe(9)
      expect(trajectoryCodec.decode(payload)).toBeNull()
      expect(trajectoryCodec.read(payload)?.formatVersion).toBe(9)
    })
  })
})
