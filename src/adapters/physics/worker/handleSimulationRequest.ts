import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { trajectoryCodec } from '../../trajectory/TrajectoryCodec'
import type { SimulationRequest, SimulationResponse } from '../simulationMessages'
import { simulateTrajectory } from './simulateTrajectory'

/**
 * Worker が受け取った依頼を処理する。シミュレーションして、事前選別に通ればエンコードする。
 * エンコード済みのバイナリは、コピーせずに渡せるよう `transfer` に入れて返す（07 の「主なポート」）。
 * 例外は投げずに `failed` の応答にする（Worker の外に例外を出すと、どの依頼の失敗か分からなくなるため）。
 */
export function handleSimulationRequest(
  request: SimulationRequest,
  now: () => number = () => performance.now(),
): { readonly response: SimulationResponse; readonly transfer: Transferable[] } {
  const { id } = request
  const started = now()
  try {
    const outcome = simulateTrajectory(
      AnimationSeed.of(request.seed),
      DiceCount.of(request.diceCount),
    )
    if (outcome.kind === 'rejected') {
      return {
        response: {
          id,
          kind: 'rejected',
          reason: outcome.reason,
          steps: outcome.steps,
          elapsedMs: now() - started,
        },
        transfer: [],
      }
    }

    const { payload, trajectory } = trajectoryCodec.encode(outcome.recording)

    return {
      response: {
        id,
        kind: 'accepted',
        payload,
        trajectory,
        steps: outcome.steps,
        elapsedMs: now() - started,
      },
      transfer: [payload],
    }
  } catch (error) {
    return { response: { id, kind: 'failed', message: String(error) }, transfer: [] }
  }
}
