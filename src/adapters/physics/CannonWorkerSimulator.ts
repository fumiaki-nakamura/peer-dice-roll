import type { PhysicsSimulator, SimulationResult } from '../../application/ports/Trajectory'
import type { AnimationSeed } from '../../domain/shared/AnimationSeed'
import type { DiceCount } from '../../domain/shared/DiceCount'
import type { SimulationRequest, SimulationResponse } from './simulationMessages'

/** Worker のうち、使う部分（テストでは、同じプロセスで動く偽物に差し替える）。 */
export type SimulationWorker = {
  postMessage(message: SimulationRequest): void
  onmessage: ((event: MessageEvent<SimulationResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  terminate(): void
}

type Pending = {
  readonly resolve: (result: SimulationResult | null) => void
  readonly reject: (error: Error) => void
}

/**
 * 物理シミュレーション（07 の `CannonWorkerSimulator`）。Web Worker の中の cannon-es で軌跡を作る（09 の I-1）。
 *
 * Worker は最初の依頼のときに起動する。ゲストとしてしか使わない端末では依頼が来ないので、
 * Worker も cannon-es も読み込まない（07 の「依存の向き」）。
 * Worker でエラーが起きたら、待っている依頼をすべて失敗にし、次の依頼で起動し直す。
 */
export class CannonWorkerSimulator implements PhysicsSimulator {
  private readonly createWorker: () => SimulationWorker
  private readonly diagnostic: (message: string) => void
  private worker: SimulationWorker | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  constructor(params: {
    /** Worker を起動する（`createSimulationWorker`）。 */
    createWorker: () => SimulationWorker
    diagnostic?: (message: string) => void
  }) {
    this.createWorker = params.createWorker
    this.diagnostic = params.diagnostic ?? (() => {})
  }

  simulate(seed: AnimationSeed, diceCount: DiceCount): Promise<SimulationResult | null> {
    const worker = this.workerOrStart()
    const id = this.nextId++

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      worker.postMessage({ id, seed, diceCount })
    })
  }

  /** Worker を止める。待っている依頼は失敗にする。 */
  dispose(): void {
    this.stop(new Error('物理シミュレーションを止めた'))
  }

  private workerOrStart(): SimulationWorker {
    if (this.worker !== null) {
      return this.worker
    }

    const worker = this.createWorker()
    worker.onmessage = (event) => this.settle(event.data)
    worker.onerror = (event) => {
      this.diagnostic(`物理シミュレーションの Worker でエラー: ${event.message}`)
      this.stop(new Error(`物理シミュレーションの Worker でエラー: ${event.message}`))
    }
    this.worker = worker

    return worker
  }

  private settle(response: SimulationResponse): void {
    const pending = this.pending.get(response.id)
    if (pending === undefined) {
      return
    }
    this.pending.delete(response.id)

    switch (response.kind) {
      case 'accepted':
        this.diagnostic(
          `軌跡を作った（${response.steps} 刻み・${Math.round(response.elapsedMs)}ms・${response.payload.byteLength} byte）`,
        )
        pending.resolve({ payload: response.payload, trajectory: response.trajectory })
        break
      case 'rejected':
        this.diagnostic(
          `事前選別で捨てた理由: ${response.reason}（${response.steps} 刻み・${Math.round(response.elapsedMs)}ms）`,
        )
        pending.resolve(null)
        break
      case 'failed':
        pending.reject(new Error(response.message))
        break
    }
  }

  private stop(error: Error): void {
    this.worker?.terminate()
    this.worker = null
    for (const pending of this.pending.values()) {
      pending.reject(error)
    }
    this.pending.clear()
  }
}
