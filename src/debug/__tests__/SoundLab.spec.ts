// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { CollisionSound } from '../../adapters/sound/collisionSound'
import { collisionSoundOf } from '../../adapters/sound/collisionSound'
import type { TrajectoryCollision } from '../../application/ports/Trajectory'
import { DEFAULT_SETTINGS, PRESETS, SoundLab } from '../SoundLab'
import SoundLabPanel from '../SoundLabPanel.vue'

function collision(overrides: Partial<TrajectoryCollision> = {}): TrajectoryCollision {
  return {
    timeMs: 100,
    dieIndex: 0,
    target: 'floor',
    impactVelocity: 20,
    angularVelocity: 60,
    ...overrides,
  }
}

function setup(saved?: string) {
  const stored = new Map<string, string>()
  if (saved !== undefined) {
    stored.set('test-sound-lab-2', saved)
  }
  const played: CollisionSound[] = []
  const lab = new SoundLab({
    player: { play: (sound) => played.push(sound) },
    storage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, value),
    },
    prefix: 'test',
  })

  return { lab, stored, played }
}

describe('SoundLab', () => {
  it('何も変えなければ、パネルを使わないときと同じ音になる', () => {
    const { lab } = setup()

    for (const [dieIndex, target] of (['floor', 'wall', 'die'] as const).entries()) {
      const hit = collision({ target, dieIndex })
      expect(lab.soundOf(hit, 0.3)).toEqual(collisionSoundOf(hit, 0.3))
    }
  })

  it('弱い衝突と、間隔の詰まった衝突は鳴らさない。時刻が戻ったら、次のロールとして数え直す', () => {
    const { lab } = setup()
    lab.settings.minImpact = 5
    lab.settings.minIntervalMs = 100

    expect(lab.soundOf(collision({ timeMs: 0 }), 0)).not.toBeNull()
    expect(lab.soundOf(collision({ timeMs: 50 }), 0)).toBeNull()
    expect(lab.soundOf(collision({ timeMs: 50, dieIndex: 1 }), 0)).not.toBeNull()
    expect(lab.soundOf(collision({ timeMs: 200, impactVelocity: 4 }), 0)).toBeNull()
    expect(lab.summary).toMatchObject({ played: 2, skipped: 2 })

    expect(lab.soundOf(collision({ timeMs: 10 }), 0)).not.toBeNull()
    expect(lab.summary).toMatchObject({ played: 1, skipped: 0 })
  })

  it('設定を保存して次も使う。壊れた値や知らない項目は使わない', async () => {
    const { lab, stored } = setup()
    lab.settings.volume = 1.5
    await flushPromises()

    expect(setup(stored.get('test-sound-lab-2')).lab.settings.volume).toBe(1.5)
    expect(setup('{"settings":{"volume":"大","unknown":1,"curve":3}}').lab.settings).toEqual({
      ...DEFAULT_SETTINGS,
      curve: 3,
    })
    expect(setup('壊れている').lab.settings).toEqual(DEFAULT_SETTINGS)
  })

  it('「旧版の再現」は、旧実装で鳴っていた式のとおりに鳴る（トレイの音量は一定、強さで高さが変わる）', () => {
    const { lab } = setup()
    lab.applyPreset(PRESETS.find(({ name }) => name === '旧版の再現')!)

    const floor = lab.sampleSoundOf('floor', 50)
    expect(floor.gain).toBeCloseTo(1 + Math.atan(-2) * 0.2, 9)
    expect(floor.playbackRate).toBeCloseTo(Math.atan(50 * 1.4 * 0.02), 9)
    const die = lab.sampleSoundOf('die', 50)
    expect(die.gain).toBeCloseTo((1 + Math.atan(60 * 0.02 - 2) * 0.2) * 1.5, 9)
    expect(die.playbackRate).toBeCloseTo(Math.atan(50 * 1.2 * 0.02), 9)
  })

  it('「旧版の式を直したもの」は、旧実装の意図した式のとおりに鳴り、幅を少し動かしても音は少ししか変わらない', () => {
    const { lab } = setup()
    lab.applyPreset(PRESETS.find(({ name }) => name === '旧版の式を直したもの')!)
    const hit = collision({ impactVelocity: 30, angularVelocity: 80 })
    const spin = 1 + Math.atan(80 * 0.02 - 2) * 0.2
    const floor = lab.soundOf(hit, 0)!
    const die = lab.soundOf({ ...hit, target: 'die', dieIndex: 1 }, 0)!

    expect(floor.gain).toBeCloseTo(Math.atan(30 * 0.02), 9)
    expect(floor.playbackRate).toBeCloseTo(spin, 9)
    expect(die.playbackRate).toBeCloseTo(spin * 1.5, 9)

    lab.settings.gainHigh += 0.01
    const nudged = lab.sampleSoundOf('floor', 30)
    expect(nudged.gain).toBeCloseTo(floor.gain, 1)
  })

  it('式を変えたら、幅もその式の元の幅にする', () => {
    const { lab } = setup()
    const original = { ...lab.settings }

    lab.setMapping('legacy')
    expect(lab.settings.gainLow).toBeCloseTo(0.686, 3)
    lab.setMapping('range')
    expect(lab.settings).toEqual(original)
  })

  it('変えた値だけを JSON にする', () => {
    const { lab } = setup()
    lab.applyPreset({ name: '', note: '', settings: { volume: 2, curve: 1 } })

    expect(JSON.parse(lab.changesAsJson())).toEqual({ volume: 2, curve: 1 })
  })
})

describe('SoundLabPanel', () => {
  it('スライダーと聴き比べのボタンで設定を変え、試しに鳴らせる', async () => {
    const { lab, played } = setup()
    const wrapper = mount(SoundLabPanel, { props: { lab } })

    const slider = (label: string) =>
      wrapper
        .findAll('.slider')
        .find((item) => item.find('.slider-head span').text() === label)!
        .find('input')
    await slider('音量').setValue('2')
    expect(lab.settings).toMatchObject({ volume: 2, mapping: 'range' })

    await wrapper.find('button[aria-label="床 強"]').trigger('click')
    expect(played).toHaveLength(1)
    expect(played[0]!.gain).toBeCloseTo(2, 9)

    const legacy = PRESETS.find(({ name }) => name === '旧版の再現')!
    const button = wrapper.findAll('button').find((item) => item.text() === legacy.name)!
    await button.trigger('click')
    expect(lab.settings).toEqual({ ...DEFAULT_SETTINGS, ...legacy.settings })
    expect(button.attributes('aria-pressed')).toBe('true')

    wrapper.unmount()
  })

  it.each(PRESETS)('「$name」から、どのつまみを動かして戻しても、元の音に戻る', async (preset) => {
    const { lab } = setup()
    lab.applyPreset(preset)
    const wrapper = mount(SoundLabPanel, { props: { lab } })
    const original = { ...lab.settings }
    const sliders = wrapper.findAll('.slider')
    expect(sliders.length).toBeGreaterThan(10)

    for (const slider of sliders) {
      const input = slider.find('input')
      await input.setValue(input.attributes('max'))
      // 動かした値のほかは変わらない（式が勝手に切り替わらない）
      const changed = Object.entries(lab.settings).filter(
        ([key, value]) => value !== original[key as keyof typeof original],
      )
      expect(changed.length).toBeLessThanOrEqual(1)
      if (changed.length === 1) {
        await slider.find('.undo').trigger('click')
      }
      expect(lab.settings).toEqual(original)
    }
    wrapper.unmount()
  })
})
