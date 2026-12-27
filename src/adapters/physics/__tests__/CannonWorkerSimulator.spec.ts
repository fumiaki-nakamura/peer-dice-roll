import { describe, expect, it, vi } from 'vitest'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { CannonWorkerSimulator, type SimulationWorker } from '../CannonWorkerSimulator'
import type { SimulationRequest, SimulationResponse } from '../simulationMessages'
import { handleSimulationRequest } from '../worker/handleSimulationRequest'

/** 同じプロセスで動く Worker。応答は `respond` で決める（既定は本物の処理）。 */
class FakeWorker implements SimulationWorker {
  onmessage: ((event: MessageEvent<SimulationResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminated = false
  readonly requests: SimulationRequest[] = []
  private readonly respond: (request: SimulationRequest) => SimulationResponse | null

  constructor(
    respond: (request: SimulationRequest) => SimulationResponse | null = (request) =>
      handleSimulationRequest(request).response,
  ) {
    this.respond = respond
  }

  postMessage(message: SimulationRequest): void {
    this.requests.push(message)
    setTimeout(() => {
      const response = this.respond(message)
      if (response !== null && !this.terminated) {
        this.onmessage?.({ data: response } as MessageEvent<SimulationResponse>)
      }
    })
  }

  terminate(): void {
    this.terminated = true
  }

  fail(message: string): void {
    this.onerror?.({ message } as ErrorEvent)
  }
}

const SEED = AnimationSeed.of(3)
const TWO = DiceCount.of(2)

describe('CannonWorkerSimulator', () => {
  it('Worker は最初の依頼のときに起動する（作っただけでは起動しない）', async () => {
    const createWorker = vi.fn(() => new FakeWorker())
    const simulator = new CannonWorkerSimulator({ createWorker })
    expect(createWorker).not.toHaveBeenCalled()

    await simulator.simulate(SEED, TWO)
    await simulator.simulate(SEED, TWO)

    expect(createWorker).toHaveBeenCalledTimes(1)
  })

  it('Worker の中で本物の物理シミュレーションをし、軌跡を返す', async () => {
    const simulator = new CannonWorkerSimulator({ createWorker: () => new FakeWorker() })

    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((seed) => simulator.simulate(AnimationSeed.of(seed), TWO)),
    )
    const accepted = results.filter((result) => result !== null)

    expect(accepted.length).toBeGreaterThan(0)
    for (const result of accepted) {
      expect(result.trajectory.diceCount).toBe(2)
      expect(result.payload.byteLength).toBeGreaterThan(0)
    }
  })

  it('同時に頼んでも、それぞれの依頼に対応する応答を返す', async () => {
    const worker = new FakeWorker((request) => ({
      id: request.id,
      kind: 'rejected',
      reason: request.seed === 1 ? 'timeout' : 'tilted',
      steps: request.seed,
      elapsedMs: 0,
    }))
    const messages: string[] = []
    const simulator = new CannonWorkerSimulator({
      createWorker: () => worker,
      diagnostic: (message) => messages.push(message),
    })

    await expect(
      Promise.all([
        simulator.simulate(AnimationSeed.of(1), TWO),
        simulator.simulate(AnimationSeed.of(2), TWO),
      ]),
    ).resolves.toEqual([null, null])
    expect(worker.requests.map((request) => request.id)).toEqual([1, 2])
    expect(messages).toEqual([
      expect.stringContaining('timeout'),
      expect.stringContaining('tilted'),
    ])
  })

  it('Worker の中で失敗したら、その依頼だけ失敗にする', async () => {
    const simulator = new CannonWorkerSimulator({
      createWorker: () =>
        new FakeWorker((request) => ({ id: request.id, kind: 'failed', message: 'こわれた' })),
    })

    await expect(simulator.simulate(SEED, TWO)).rejects.toThrow('こわれた')
  })

  it('Worker でエラーが起きたら、待っている依頼を失敗にし、次の依頼で起動し直す', async () => {
    const workers: FakeWorker[] = []
    const simulator = new CannonWorkerSimulator({
      createWorker: () => {
        const worker = new FakeWorker(workers.length === 0 ? () => null : undefined)
        workers.push(worker)

        return worker
      },
    })

    const waiting = simulator.simulate(SEED, TWO)
    workers[0]!.fail('Worker が落ちた')

    await expect(waiting).rejects.toThrow('Worker が落ちた')
    expect(workers[0]!.terminated).toBe(true)
    await simulator.simulate(SEED, TWO)
    expect(workers).toHaveLength(2)
  })

  it('止めると、Worker を終了し、待っている依頼を失敗にする', async () => {
    const worker = new FakeWorker(() => null)
    const simulator = new CannonWorkerSimulator({ createWorker: () => worker })

    const waiting = simulator.simulate(SEED, TWO)
    simulator.dispose()

    await expect(waiting).rejects.toThrow()
    expect(worker.terminated).toBe(true)
  })
})
