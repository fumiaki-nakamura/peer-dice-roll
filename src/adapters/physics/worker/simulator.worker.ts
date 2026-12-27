import type { SimulationRequest } from '../simulationMessages'
import { handleSimulationRequest } from './handleSimulationRequest'

/*
 * 物理シミュレーションの Web Worker の入り口（09 の I-1）。ホストの端末でだけ起動する。
 * 依頼は1件ずつ、届いた順に処理する（シミュレーションは同期処理なので、重ならない）。
 */

self.addEventListener('message', (event: MessageEvent<SimulationRequest>) => {
  const { response, transfer } = handleSimulationRequest(event.data)
  self.postMessage(response, { transfer })
})
