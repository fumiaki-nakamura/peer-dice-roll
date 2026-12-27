import type { AnimationSeed } from '../shared/AnimationSeed'
import { requireIntegerInRange } from '../shared/assert'
import type { DeviceId } from '../shared/DeviceId'
import type { DiceCount } from '../shared/DiceCount'
import type { DieFace } from '../shared/DieFace'
import { DomainError } from '../shared/DomainError'
import type { FormatVersion } from '../shared/FormatVersion'
import type { HostSessionId } from '../shared/HostSessionId'
import { TrajectoryId } from '../shared/TrajectoryId'

/**
 * プールに入った軌跡のメタ情報。バイナリ本体はアダプタの軌跡キャッシュが持つ。
 * 変更できない（凍結した）オブジェクト。配信状況はプールが持つ。
 */
export type PooledTrajectory = {
  readonly trajectoryId: TrajectoryId
  readonly diceCount: DiceCount
  /** 静止したときの、面の回転を足す前の上面。 */
  readonly naturalFaces: readonly DieFace[]
  readonly frameCount: number
  /** 動き出しから全ダイスが静止するまでの時間（ミリ秒）。ロール中の長さに使う（R-26）。 */
  readonly durationMs: number
  readonly seed: AnimationSeed
}

/** シミュレーションが終わり、事前選別に合格した軌跡（T-2）。プールに入れる前の形。 */
export type SimulatedTrajectory = {
  readonly formatVersion: FormatVersion
  readonly diceCount: DiceCount
  readonly naturalFaces: readonly DieFace[]
  readonly frameCount: number
  readonly durationMs: number
  readonly seed: AnimationSeed
}

type Entry = {
  readonly trajectory: PooledTrajectory
  /** 受け取り済みのゲスト端末。 */
  readonly deliveredTo: Set<DeviceId>
}

/** フレーム数の上限（ヘッダーの u16）。 */
const MAX_FRAME_COUNT = 0xffff

/** 演出の長さの上限。10秒以内に静止しない軌跡は事前選別で捨てる（Q-28）。 */
const MAX_DURATION_MS = 10_000

/**
 * 軌跡プール（集約）。ホストが用意した未使用の軌跡と、各ゲスト端末への配信状況を持つ。ホストだけが持つ。
 *
 * - 貯めるのは現在のダイス数の軌跡だけ（T-1）
 * - 取り出せるのは、オンラインの全ゲスト端末が受け取り済みの軌跡だけ。先に入れたものから（T-5）
 * - 取り出せる軌跡がなければ準備中（T-9）。準備中かどうかはルームの状態に含めない
 *
 * ホスト端末は作った軌跡を必ず自分の軌跡キャッシュに入れるので（09 の I-2）、配信先として数えない。
 */
export class TrajectoryPool {
  static readonly MIN_CAPACITY = 2
  static readonly DEFAULT_CAPACITY = 3

  readonly hostSessionId: HostSessionId
  readonly formatVersion: FormatVersion
  readonly capacity: number
  private currentDiceCount: DiceCount
  private entries: Entry[] = []
  private nextTrajectoryId: number = TrajectoryId.FIRST

  constructor(params: {
    hostSessionId: HostSessionId
    formatVersion: FormatVersion
    diceCount: DiceCount
    /** 既定3（環境変数 `VITE_TRAJECTORY_POOL_SIZE`）。2未満なら `INVALID_VALUE` で拒否する。 */
    capacity?: number
  }) {
    const capacity = params.capacity ?? TrajectoryPool.DEFAULT_CAPACITY
    requireIntegerInRange(
      'プールの容量',
      capacity,
      TrajectoryPool.MIN_CAPACITY,
      Number.MAX_SAFE_INTEGER,
    )

    this.hostSessionId = params.hostSessionId
    this.formatVersion = params.formatVersion
    this.capacity = capacity
    this.currentDiceCount = params.diceCount
  }

  /** 貯める対象のダイス数。 */
  get diceCount(): DiceCount {
    return this.currentDiceCount
  }

  /** 未使用の軌跡（先に入れた順）。 */
  get trajectories(): readonly PooledTrajectory[] {
    return this.entries.map((entry) => entry.trajectory)
  }

  /** ダイス数を変える。変わったら、それまでの軌跡はすべて捨てる（T-1）。 */
  changeDiceCount(diceCount: DiceCount): void {
    if (diceCount === this.currentDiceCount) {
      return
    }

    this.currentDiceCount = diceCount
    this.entries = []
  }

  /** 容量に空きがあるか。あるあいだ、ホストはシミュレーションを続ける。 */
  needsMore(): boolean {
    return this.entries.length < this.capacity
  }

  /**
   * シミュレーションした軌跡を入れ、軌跡 ID を振る。
   *
   * シミュレーションの間にダイス数が変わった、またはプールが満杯になったときは、入れずに `null` を返す
   * （その軌跡は捨てる）。データ形式の版が違えば `FORMAT_MISMATCH` で拒否する（T-8）。
   */
  add(simulated: SimulatedTrajectory): PooledTrajectory | null {
    if (simulated.formatVersion !== this.formatVersion) {
      throw new DomainError(
        'FORMAT_MISMATCH',
        `軌跡のデータ形式の版がプールと違う: ${simulated.formatVersion}（プールは ${this.formatVersion}）`,
      )
    }
    requireIntegerInRange(
      '自然な出目の数',
      simulated.naturalFaces.length,
      simulated.diceCount,
      simulated.diceCount,
    )
    requireIntegerInRange('フレーム数', simulated.frameCount, 1, MAX_FRAME_COUNT)
    requireIntegerInRange('演出の長さ', simulated.durationMs, 1, MAX_DURATION_MS)

    if (simulated.diceCount !== this.currentDiceCount || !this.needsMore()) {
      return null
    }

    const trajectory: PooledTrajectory = Object.freeze({
      trajectoryId: TrajectoryId.of(this.nextTrajectoryId),
      diceCount: simulated.diceCount,
      naturalFaces: Object.freeze([...simulated.naturalFaces]),
      frameCount: simulated.frameCount,
      durationMs: simulated.durationMs,
      seed: simulated.seed,
    })
    this.nextTrajectoryId++
    this.entries.push({ trajectory, deliveredTo: new Set() })

    return trajectory
  }

  /** ゲスト端末から受信確認が届いた。プールにない軌跡（使用済み・破棄済み）なら何もしない。 */
  markDelivered(trajectoryId: TrajectoryId, deviceId: DeviceId): void {
    this.findEntry(trajectoryId)?.deliveredTo.add(deviceId)
  }

  /**
   * 再接続したゲスト端末の配信状況を、その端末が手元に持っている軌跡に合わせ直す。
   * リロードして軌跡キャッシュが空になった端末なら、すべて未配信に戻る。
   */
  syncDeliveries(deviceId: DeviceId, cachedTrajectoryIds: Iterable<TrajectoryId>): void {
    const cached = new Set(cachedTrajectoryIds)
    for (const entry of this.entries) {
      if (cached.has(entry.trajectory.trajectoryId)) {
        entry.deliveredTo.add(deviceId)
      } else {
        entry.deliveredTo.delete(deviceId)
      }
    }
  }

  /** ルームからいなくなった端末を、配信先から消す（T-7）。 */
  forgetDevice(deviceId: DeviceId): void {
    for (const entry of this.entries) {
      entry.deliveredTo.delete(deviceId)
    }
  }

  /** その軌跡を受け取り済みのゲスト端末。プールにない軌跡なら `null`。 */
  deliveredTo(trajectoryId: TrajectoryId): readonly DeviceId[] | null {
    const entry = this.findEntry(trajectoryId)

    return entry === undefined ? null : [...entry.deliveredTo]
  }

  /** その端末にまだ送っていない軌跡（先に入れた順）。後から接続した端末へは、これを優先して送る。 */
  undeliveredFor(deviceId: DeviceId): readonly PooledTrajectory[] {
    return this.entries
      .filter((entry) => !entry.deliveredTo.has(deviceId))
      .map((entry) => entry.trajectory)
  }

  /**
   * 振れるか（準備中でないか。T-9）。オンラインのゲスト端末がいなければ（ソロなど）、軌跡が1つあればよい。
   * ダイス数がプールと違えば振れない（T-3）。
   */
  isReady(diceCount: DiceCount, onlineGuests: Iterable<DeviceId>): boolean {
    return this.findTakable(diceCount, onlineGuests) !== undefined
  }

  /**
   * ロールに使う軌跡を取り出す（T-5）。取り出した軌跡はプールから消え、二度と使わない（T-4）。
   * 取り出せる軌跡がなければ（準備中）`null`。
   */
  take(diceCount: DiceCount, onlineGuests: Iterable<DeviceId>): PooledTrajectory | null {
    const entry = this.findTakable(diceCount, onlineGuests)
    if (entry === undefined) {
      return null
    }

    this.entries = this.entries.filter((other) => other !== entry)

    return entry.trajectory
  }

  private findEntry(trajectoryId: TrajectoryId): Entry | undefined {
    return this.entries.find((entry) => entry.trajectory.trajectoryId === trajectoryId)
  }

  private findTakable(diceCount: DiceCount, onlineGuests: Iterable<DeviceId>): Entry | undefined {
    if (diceCount !== this.currentDiceCount) {
      return undefined
    }

    const guests = [...onlineGuests]

    return this.entries.find((entry) => guests.every((guest) => entry.deliveredTo.has(guest)))
  }
}
