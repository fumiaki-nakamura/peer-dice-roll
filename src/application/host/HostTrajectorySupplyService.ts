import { type RandomSource, randomInt } from '../../domain/outcome/RandomSource'
import { AnimationSeed } from '../../domain/shared/AnimationSeed'
import { UINT32_MAX } from '../../domain/shared/assert'
import type { DeviceId } from '../../domain/shared/DeviceId'
import type { TrajectoryId } from '../../domain/shared/TrajectoryId'
import type { TrajectoryRef } from '../../domain/shared/TrajectoryRef'
import type { TrajectoryPool } from '../../domain/trajectory/TrajectoryPool'
import type { PhysicsSimulator, TrajectoryCache, TrajectoryHeaders } from '../ports/Trajectory'
import type { EventMessage } from '../protocol/messages'
import type { HostRoomService } from './HostRoomService'

/**
 * 演出の軌跡の準備と配信（07 の `HostTrajectorySupplyService`。09 の全体の流れ）。ホストだけで動く。
 *
 * - 現在のダイス数のプールが上限未満のあいだ、物理シミュレーションで軌跡を作り続ける（1件ずつ）
 * - 事前選別に合格した軌跡をプールに入れ、軌跡 ID をヘッダーに書き込み、自分の軌跡キャッシュに入れる（I-2）
 * - オンラインのゲストに送る（事前配信）。後から接続した端末には、まだ送っていない軌跡を全部送る（Q-43）
 * - ダイス数が変わったら、捨てた軌跡をキャッシュからも消し、新しいダイス数で作り直す（T-1）
 *
 * 受信確認の記録と準備中かどうかの判定は `HostRoomService` が行う。
 * 演出中に新しい軌跡の配信を止める最適化（Q-38）はまだ入れていない。
 */
export class HostTrajectorySupplyService {
  /** 事前選別で続けて捨てたら、次のきっかけ（ロール・ダイス数の変更）まで作るのをやめる回数。 */
  static readonly MAX_CONSECUTIVE_FAILURES = 20

  private readonly host: HostRoomService
  private readonly pool: TrajectoryPool
  private readonly simulator: PhysicsSimulator
  private readonly headers: TrajectoryHeaders
  private readonly cache: TrajectoryCache
  private readonly random: RandomSource
  private readonly diagnostic: (message: string) => void

  /** プールに入っていて、キャッシュにも入れた軌跡（ロールで使われたら、再生の側に任せる）。 */
  private readonly pooledIds = new Set<TrajectoryId>()
  private running: Promise<void> | null = null
  private unsubscribe: (() => void) | null = null

  constructor(params: {
    host: HostRoomService
    pool: TrajectoryPool
    simulator: PhysicsSimulator
    headers: TrajectoryHeaders
    cache: TrajectoryCache
    /** 演出シードを決める乱数源。 */
    random: RandomSource
    /** 開発用の記録（09 「開発中は console.debug で確かめる」）。 */
    diagnostic?: (message: string) => void
  }) {
    this.host = params.host
    this.pool = params.pool
    this.simulator = params.simulator
    this.headers = params.headers
    this.cache = params.cache
    this.random = params.random
    this.diagnostic = params.diagnostic ?? (() => {})
  }

  /** 軌跡の準備を始める（ルームを開いたとき）。 */
  start(): void {
    if (this.unsubscribe !== null) {
      return
    }
    this.unsubscribe = this.host.subscribe({
      events: (messages) => this.handleEvents(messages),
      joined: (deviceId) => this.sendUndelivered(deviceId),
    })
    this.pump()
  }

  /** やめる（ルームを閉じたとき）。シミュレーション中の軌跡は捨てる。 */
  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  /** いま進んでいるシミュレーションが終わるまで待つ（テスト用）。 */
  async whenIdle(): Promise<void> {
    while (this.running !== null) {
      await this.running
    }
  }

  private get active(): boolean {
    return this.unsubscribe !== null
  }

  private handleEvents(messages: readonly EventMessage[]): void {
    for (const { event } of messages) {
      switch (event.type) {
        case 'DiceRolled':
          // 使われた軌跡は、再生の側（RollPlayback）が再生した後に軌跡保存庫へ移す
          this.pooledIds.delete(event.record.trajectory.trajectoryId)
          break
        case 'DiceSettingsChanged':
          this.dropDiscarded()
          break
        default:
          break
      }
    }
    this.pump()
  }

  /** プールから捨てられた軌跡を、キャッシュからも消す（ダイス数が変わったとき。T-1）。 */
  private dropDiscarded(): void {
    const pooled = new Set(this.pool.trajectories.map((trajectory) => trajectory.trajectoryId))
    for (const trajectoryId of this.pooledIds) {
      if (!pooled.has(trajectoryId)) {
        this.cache.delete(this.refOf(trajectoryId))
        this.pooledIds.delete(trajectoryId)
      }
    }
  }

  /** まだ送っていない軌跡を、その端末に全部送る（後から接続した端末。新しい軌跡の配信より先に送る）。 */
  private sendUndelivered(deviceId: DeviceId): void {
    for (const trajectory of this.pool.undeliveredFor(deviceId)) {
      const payload = this.cache.get(this.refOf(trajectory.trajectoryId))
      if (payload !== null) {
        this.host.sendTrajectory(deviceId, payload)
      }
    }
  }

  /** プールが満ちるまで、1件ずつ作る。すでに動いていれば何もしない。 */
  private pump(): void {
    if (this.running !== null || !this.active || !this.pool.needsMore()) {
      return
    }
    this.running = this.fill().finally(() => {
      this.running = null
    })
  }

  private async fill(): Promise<void> {
    let failures = 0
    while (this.active && this.pool.needsMore()) {
      const diceCount = this.pool.diceCount
      const seed = AnimationSeed.of(randomInt(this.random, UINT32_MAX) + 1)
      const result = await this.simulator.simulate(seed, diceCount).catch((error: unknown) => {
        this.diagnostic(`シミュレーションに失敗した: ${String(error)}`)

        return null
      })
      if (!this.active) {
        return
      }
      if (result === null) {
        failures++
        this.diagnostic(`事前選別で捨てた（seed ${seed}）`)
        if (failures >= HostTrajectorySupplyService.MAX_CONSECUTIVE_FAILURES) {
          this.diagnostic('事前選別で続けて捨てたので、作るのをいったんやめる')
          return
        }
        continue
      }
      failures = 0

      // シミュレーションの間にダイス数が変わった・満杯になったなら、プールに入らない（捨てる）
      const pooled = this.pool.add(result.trajectory)
      if (pooled === null) {
        continue
      }
      const ref = this.refOf(pooled.trajectoryId)
      const payload = this.headers.stamp(result.payload, ref)
      this.cache.put(ref, payload)
      this.pooledIds.add(pooled.trajectoryId)
      this.diagnostic(`軌跡 ${pooled.trajectoryId} をプールに入れた（ダイス ${diceCount} 個）`)

      for (const deviceId of this.host.onlineGuests()) {
        this.host.sendTrajectory(deviceId, payload)
      }
      this.host.refreshReadiness()
    }
  }

  private refOf(trajectoryId: TrajectoryId): TrajectoryRef {
    return { hostSessionId: this.pool.hostSessionId, trajectoryId }
  }
}
