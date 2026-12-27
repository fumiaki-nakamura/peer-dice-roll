import type { StagePlayRequest, StagePlayer } from '../../application/ports/Stage'

/**
 * 描画しない演出の再生。軌跡の長さだけ待って終える。
 * 3D の描画（`ThreeStagePlayer`）ができるまでの代わりで、ロール中の長さ（R-26）を本物と同じにする。
 */
export class HeadlessStagePlayer implements StagePlayer {
  play(request: StagePlayRequest): Promise<void> {
    const { trajectory, signal } = request
    if (signal?.aborted === true) {
      return Promise.resolve()
    }

    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', finish)
        resolve()
      }
      const timer = setTimeout(finish, trajectory.durationMs)
      signal?.addEventListener('abort', finish, { once: true })
    })
  }
}
