import type { SimulationWorker } from './CannonWorkerSimulator'

/**
 * 物理シミュレーションの Web Worker を起動する。
 * Vite はこの `new Worker(new URL(...), ...)` の形を見つけて、Worker を別のバンドルにする（cannon-es はそちらにだけ入る）。
 */
export function createSimulationWorker(): SimulationWorker {
  return new Worker(new URL('./worker/simulator.worker.ts', import.meta.url), {
    type: 'module',
    name: 'p2pdice-physics',
  })
}
