import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DecodedTrajectory } from '../../../application/ports/Trajectory'
import { HeadlessStagePlayer } from '../HeadlessStagePlayer'

const trajectory = { durationMs: 1500 } as DecodedTrajectory

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('HeadlessStagePlayer', () => {
  it('軌跡の長さだけ待って終える', async () => {
    const finished = vi.fn()
    void new HeadlessStagePlayer().play({ trajectory, faces: [] }).then(finished)

    await vi.advanceTimersByTimeAsync(1499)
    expect(finished).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(finished).toHaveBeenCalled()
  })

  it('中断されたら、すぐに終える', async () => {
    const controller = new AbortController()
    const finished = vi.fn()
    void new HeadlessStagePlayer()
      .play({ trajectory, faces: [], signal: controller.signal })
      .then(finished)

    controller.abort()
    await vi.advanceTimersByTimeAsync(0)

    expect(finished).toHaveBeenCalled()
  })
})
