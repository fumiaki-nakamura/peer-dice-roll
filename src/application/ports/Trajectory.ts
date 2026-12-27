import type { AnimationSeed } from '../../domain/shared/AnimationSeed'
import type { DiceCount } from '../../domain/shared/DiceCount'
import type { DieFace } from '../../domain/shared/DieFace'
import type { FormatVersion } from '../../domain/shared/FormatVersion'
import type { HostSessionId } from '../../domain/shared/HostSessionId'
import type { RollId } from '../../domain/shared/RollId'
import type { TrajectoryId } from '../../domain/shared/TrajectoryId'
import type { TrajectoryRef } from '../../domain/shared/TrajectoryRef'
import type { SimulatedTrajectory } from '../../domain/trajectory/TrajectoryPool'

/** シミュレーションして事前選別に合格した軌跡。バイナリのヘッダーの軌跡 ID は、まだ決まっていない。 */
export type SimulationResult = {
  /** エンコード済みの軌跡（09 の2章）。物理エンジンの状態や量子化前の値は含まない（I-2, I-3）。 */
  readonly payload: ArrayBuffer
  readonly trajectory: SimulatedTrajectory
}

/**
 * 物理シミュレーション（07 の `PhysicsSimulator`）。ホストだけが使い、Web Worker の中で動く（I-1）。
 * 返すのはエンコード済みのバイナリとメタ情報だけ（I-2, I-3）。
 */
export interface PhysicsSimulator {
  /** 演出シードとダイス数から軌跡を作る。事前選別で捨てたら `null`（T-2）。 */
  simulate(seed: AnimationSeed, diceCount: DiceCount): Promise<SimulationResult | null>
}

/** 軌跡のバイナリのヘッダーのうち、受け渡しに使う項目（09 の2章）。 */
export type TrajectoryHeader = {
  readonly formatVersion: FormatVersion
  readonly hostSessionId: HostSessionId
  readonly trajectoryId: TrajectoryId
  readonly diceCount: DiceCount
}

/**
 * 軌跡のバイナリのヘッダーを読み書きする（軌跡コーデックの一部）。
 * 軌跡 ID はプールに入れたときに決まるので、シミュレーションの後でヘッダーに書き込む。
 */
export interface TrajectoryHeaders {
  /**
   * ヘッダーを読む。壊れている・軌跡 ID が書かれていなければ `null`。
   * データ形式の版が違うバイナリは、どの版でも同じ位置にある項目だけを読んで返す（版の違いを呼び出し側が判断できるように）。
   */
  read(payload: ArrayBuffer): TrajectoryHeader | null
  /** 軌跡 ID とホストのセッションを書き込んだ複製を返す（元のバイナリは変えない）。 */
  stamp(payload: ArrayBuffer, ref: TrajectoryRef): ArrayBuffer
}

/** 衝突の相手（効果音の鳴らし分けに使う）。 */
export type CollisionTarget = 'floor' | 'wall' | 'die'

/** 衝突イベント（09 の2章。効果音用）。 */
export type TrajectoryCollision = {
  /** 動き出しからのミリ秒。フレームの番号ではなく時刻で持つ（記録のフレームレートを変えても音がずれないように）。 */
  readonly timeMs: number
  readonly dieIndex: number
  readonly target: CollisionTarget
  /** 衝突の速さ。 */
  readonly impactVelocity: number
  /** 衝突したときの角速度の大きさ。 */
  readonly angularVelocity: number
}

/**
 * デコードした軌跡。演出の再生（`StagePlayer`）が受け取るのはこれだけ（09 の I-2, I-4）。
 * 静止したダイスの省いたフレームは、最後の姿勢で埋めてある。
 *
 * 配列は大きいので、Vue のリアクティブな状態に入れない（09 の A-3）。
 */
export type DecodedTrajectory = {
  readonly header: TrajectoryHeader
  /** 記録のフレームレート（Hz）。 */
  readonly frameRate: number
  readonly frameCount: number
  /** 最初のフレームから最後のフレームまでの時間（ミリ秒）。 */
  readonly durationMs: number
  /** 静止したときの、面の回転を足す前の上面。 */
  readonly naturalFaces: readonly DieFace[]
  readonly seed: AnimationSeed
  /** 位置 (x, y, z)。フレームごとに、ダイスの順に並べる（長さ = フレーム数 × ダイス数 × 3）。 */
  readonly positions: Float32Array
  /**
   * 姿勢の四元数 (x, y, z, w)。並びは位置と同じ（長さ = フレーム数 × ダイス数 × 4）。
   * 補間しやすいように、同じダイスの前のフレームとの内積が負にならないよう符号をそろえてある。
   */
  readonly rotations: Float32Array
  /** 時刻の順。 */
  readonly collisions: readonly TrajectoryCollision[]
}

/**
 * 再生が終わった軌跡を、記録の `rollId` で引けるように保存しておく場所（07 の `TrajectoryArchive`。09 の 6）。
 * 見直しに使う。ゲームの開始と履歴のリセットで空にする。
 * 保存・取得した `ArrayBuffer` への参照を持ち続けない（A-1, A-5）。
 */
export interface TrajectoryArchive {
  /** 保存する。容量超過やプライベートブラウズなどで保存できなければ `false`（エラーにはしない）。 */
  save(rollId: RollId, payload: ArrayBuffer): Promise<boolean>
  /** 保存した軌跡。なければ `null`。 */
  load(rollId: RollId): Promise<ArrayBuffer | null>
  /** 保存済みの記録（起動したときに、見直せる記録を知るため。A-4）。 */
  list(): Promise<RollId[]>
  /** すべて消す。 */
  clear(): Promise<void>
}

/** 軌跡のバイナリをデコードする（軌跡コーデックの一部）。 */
export interface TrajectoryDecoder {
  /** デコードする。壊れている・版が違う・軌跡 ID が書かれていなければ `null`。 */
  decode(payload: ArrayBuffer): DecodedTrajectory | null
}

/**
 * 受け取った（ホストは作った）軌跡を、軌跡 ID で引けるように置いておく場所（07 の `TrajectoryCache`）。メモリのみ。
 * 再生が終わった軌跡は、軌跡保存庫（IndexedDB）に移して、ここからは消す（09 の 6）。
 */
export interface TrajectoryCache {
  put(ref: TrajectoryRef, payload: ArrayBuffer): void
  get(ref: TrajectoryRef): ArrayBuffer | null
  delete(ref: TrajectoryRef): void
  /** そのセッションの軌跡 ID（入れた順）。 */
  idsOf(hostSessionId: HostSessionId): TrajectoryId[]
  /** 指定したセッション以外の軌跡をすべて消す（ホストのセッションが変わったとき。09）。 */
  retainOnly(hostSessionId: HostSessionId): void
}
