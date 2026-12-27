import type {
  DecodedTrajectory,
  TrajectoryDecoder,
  TrajectoryHeader,
  TrajectoryHeaders,
} from '../../application/ports/Trajectory'
import { AnimationSeed } from '../../domain/shared/AnimationSeed'
import { DiceCount } from '../../domain/shared/DiceCount'
import { DieFace } from '../../domain/shared/DieFace'
import { FormatVersion } from '../../domain/shared/FormatVersion'
import { HostSessionId } from '../../domain/shared/HostSessionId'
import { TrajectoryId } from '../../domain/shared/TrajectoryId'
import type { TrajectoryRef } from '../../domain/shared/TrajectoryRef'

/*
 * フレームを持たない、テスト用の軌跡の形式（`PlaceholderSimulator` と組で使う）。
 * アプリでは本物の軌跡コーデック（`TrajectoryCodec`）を使う。
 * 受け渡しに要るヘッダーの項目だけを持ち、先頭の並びは本物と同じ。
 *
 * [0] 形式の版 u8 / [1..4] ホストセッション ID u32 / [5..8] 軌跡 ID u32（0 は未記入）/ [9] ダイス数 u8 /
 * [10..13] 演出シード u32（すべてリトルエンディアン）
 */

/**
 * テスト用の形式の、データ形式の版。本物の版（`TRAJECTORY_FORMAT_VERSION`）と重ならないように、
 * 版の上限の 255 にする（本物の端末とはつながらない）。
 */
export const PLACEHOLDER_FORMAT_VERSION = FormatVersion.of(255)

const LENGTH = 14

/** 暫定の形式の軌跡を作る。軌跡 ID とホストのセッションは、プールに入れた後で書き込む。 */
export function encodePlaceholderTrajectory(
  formatVersion: FormatVersion,
  diceCount: DiceCount,
  seed: AnimationSeed,
): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(LENGTH))
  view.setUint8(0, formatVersion)
  view.setUint8(9, diceCount)
  view.setUint32(10, seed, true)

  return view.buffer
}

/** 暫定の形式の軌跡のヘッダーを読み書きする。 */
export const placeholderHeaders: TrajectoryHeaders = {
  read(payload: ArrayBuffer): TrajectoryHeader | null {
    if (payload.byteLength !== LENGTH) {
      return null
    }
    const view = new DataView(payload)
    try {
      return {
        formatVersion: FormatVersion.of(view.getUint8(0)),
        hostSessionId: HostSessionId.of(view.getUint32(1, true)),
        trajectoryId: TrajectoryId.of(view.getUint32(5, true)),
        diceCount: DiceCount.of(view.getUint8(9)),
      }
    } catch {
      return null
    }
  },

  stamp(payload: ArrayBuffer, ref: TrajectoryRef): ArrayBuffer {
    const copy = payload.slice(0)
    const view = new DataView(copy)
    view.setUint32(1, ref.hostSessionId, true)
    view.setUint32(5, ref.trajectoryId, true)

    return copy
  },
}

/**
 * テスト用の形式の軌跡をデコードする。フレームを持たないので、ダイスが並んで止まっている1フレームだけの、
 * 長さ0の軌跡にする（再生の経路を、時間をかけずに通すため）。
 */
export const placeholderDecoder: TrajectoryDecoder = {
  decode(payload: ArrayBuffer): DecodedTrajectory | null {
    const header = placeholderHeaders.read(payload)
    if (header === null) {
      return null
    }
    const seed = AnimationSeed.of(new DataView(payload).getUint32(10, true))
    const { diceCount } = header

    return {
      header,
      frameRate: 60,
      frameCount: 1,
      durationMs: 0,
      naturalFaces: placeholderNaturalFaces(seed, diceCount),
      seed,
      positions: Float32Array.from({ length: diceCount * 3 }, (_, index) =>
        index % 3 === 0 ? Math.floor(index / 3) - diceCount / 2 : index % 3 === 1 ? 0.5 : 0,
      ),
      rotations: Float32Array.from({ length: diceCount * 4 }, (_, index) =>
        index % 4 === 3 ? 1 : 0,
      ),
      collisions: [],
    }
  },
}

/** 演出シードから決まる自然な出目（32bit の xorshift）。同じシードなら同じ出目になる。 */
export function placeholderNaturalFaces(seed: AnimationSeed, diceCount: DiceCount): DieFace[] {
  let state = seed >>> 0

  return Array.from({ length: diceCount }, () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0

    return DieFace.of((state % DieFace.MAX) + DieFace.MIN)
  })
}
