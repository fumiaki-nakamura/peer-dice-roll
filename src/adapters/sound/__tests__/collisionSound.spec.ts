import { describe, expect, it } from 'vitest'
import type { TrajectoryCollision } from '../../../application/ports/Trajectory'
import { COLLISION_SOUND_TUNING, collisionSoundOf } from '../collisionSound'

function collision(overrides: Partial<TrajectoryCollision> = {}): TrajectoryCollision {
  return {
    timeMs: 100,
    dieIndex: 0,
    target: 'floor',
    impactVelocity: 50,
    angularVelocity: 100,
    ...overrides,
  }
}

describe('collisionSoundOf', () => {
  it('弱い衝突はごく小さく低く、強く当たるほど大きく高い。回転の速さでは変わらない', () => {
    const soundAt = (impactVelocity: number) => collisionSoundOf(collision({ impactVelocity }), 0)

    // ごく弱い衝突は聞こえず、超低音にもならない
    expect(soundAt(0)).toMatchObject({ gain: 0, playbackRate: 0.45 })
    expect(soundAt(6).gain).toBeLessThan(0.01)
    // 半分の速さなら、曲がり方の 2.8 乗の分だけ上がる
    expect(soundAt(30).gain).toBeCloseTo(0.5 ** 2.8, 9)
    expect(soundAt(30).playbackRate).toBeCloseTo(0.45 + 1.35 * 0.5 ** 2.8, 9)
    // 強い衝突は、幅の上で止まる
    expect(soundAt(-60).gain).toBeCloseTo(1, 9)
    expect(soundAt(1000).playbackRate).toBeCloseTo(1.8, 9)
    expect(collisionSoundOf(collision({ angularVelocity: 200 }), 0)).toEqual(
      collisionSoundOf(collision(), 0),
    )
  })

  it('ダイス同士と、床・壁とで、素材を分ける', () => {
    expect(collisionSoundOf(collision({ target: 'die' }), 0).sample).toBe('dieToDie')
    expect(collisionSoundOf(collision({ target: 'floor' }), 0).sample).toBe('dieToTray')
    expect(collisionSoundOf(collision({ target: 'wall' }), 0).sample).toBe('dieToTray')
  })

  it('幅の下を 0 にしても、再生が終わる速さで鳴らす', () => {
    const range = { gain: [0, 1], playbackRate: [0, 1] } as const
    const sound = collisionSoundOf(collision({ impactVelocity: 0 }), 0, {
      ...COLLISION_SOUND_TUNING,
      range,
    })

    expect(sound.playbackRate).toBe(0.05)
  })

  it('左右の定位は、画面の左右の位置を −1〜1 に収めて使う', () => {
    expect(collisionSoundOf(collision(), 0.4).pan).toBe(0.4)
    expect(collisionSoundOf(collision(), -1.8).pan).toBe(-1)
    expect(collisionSoundOf(collision(), 3).pan).toBe(1)
    expect(collisionSoundOf(collision(), Number.NaN).pan).toBe(0)
  })
})
