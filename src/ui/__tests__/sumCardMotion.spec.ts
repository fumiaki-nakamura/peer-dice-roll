// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { ElementSumCardMotion, type SumCardElements } from '../sumCardMotion'

/** `animate` の偽物。作ったアニメーションを記録し、手で終える。 */
class FakeAnimations {
  readonly created: {
    keyframes: Keyframe[]
    options: KeyframeAnimationOptions
    finish: () => void
    cancel: ReturnType<typeof vi.fn>
    updatePlaybackRate: ReturnType<typeof vi.fn>
  }[] = []

  install(element: HTMLElement): void {
    element.animate = ((keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      let finish: () => void = () => {}
      let cancel: () => void = () => {}
      const finished = new Promise<void>((resolve, reject) => {
        finish = resolve
        cancel = () => reject(new DOMException('canceled', 'AbortError'))
      })
      const entry = {
        keyframes,
        options,
        finish,
        cancel: vi.fn(cancel),
        updatePlaybackRate: vi.fn(),
      }
      this.created.push(entry)

      return {
        finished,
        cancel: entry.cancel,
        updatePlaybackRate: entry.updatePlaybackRate,
      } as unknown as Animation
    }) as HTMLElement['animate']
  }

  get last() {
    return this.created.at(-1)!
  }
}

function setup(animated: boolean) {
  const elements: SumCardElements = {
    card: document.createElement('div'),
    face: document.createElement('span'),
    afterimage: document.createElement('span'),
  }
  const animations = new FakeAnimations()
  animations.install(elements.face)
  animations.install(elements.card)
  animations.install(elements.afterimage)
  const motion = new ElementSumCardMotion(elements, { animated })

  return { ...elements, animations, motion }
}

/** 待っている側を進める。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve()
  }
}

describe('ElementSumCardMotion', () => {
  it('裏返す: 真横まで倒してから数字を置き換え、起こして終える', async () => {
    const { card, face, animations, motion } = setup(true)
    motion.show('7', true)
    expect(face.textContent).toBe('7')
    expect(card.classList.contains('rolling')).toBe(true)

    const flipped = vi.fn()
    void motion.flip('9', 120).then(flipped)
    expect(animations.last.keyframes).toEqual([
      { transform: 'rotateY(0deg)' },
      { transform: 'rotateY(90deg)' },
    ])
    expect(animations.last.options.duration).toBe(120)
    expect(face.textContent).toBe('7')

    animations.last.finish()
    await settle()
    expect(face.textContent).toBe('9')
    expect(animations.last.keyframes).toEqual([
      { transform: 'rotateY(-90deg)' },
      { transform: 'rotateY(0deg)' },
    ])

    animations.last.finish()
    await settle()
    expect(flipped).toHaveBeenCalled()
  })

  it('裏返している途中で速さを変える', () => {
    const { animations, motion } = setup(true)

    void motion.flip('9', 120)
    motion.pace(40)

    expect(animations.last.updatePlaybackRate).toHaveBeenCalledWith(3)
  })

  it('置き直したら、裏返しを打ち切って終える', async () => {
    const { face, animations, motion } = setup(true)
    const flipped = vi.fn()
    void motion.flip('9', 120).then(flipped)

    motion.show('3', true)
    await settle()

    expect(animations.last.cancel).toHaveBeenCalled()
    expect(flipped).toHaveBeenCalled()
    expect(face.textContent).toBe('3')
  })

  it('確定したら、転がり中の見た目をやめ、残像を出す', () => {
    const { card, face, afterimage, animations, motion } = setup(true)
    motion.show('', true)

    motion.settle('11')

    expect(face.textContent).toBe('11')
    expect(card.classList.contains('rolling')).toBe(false)
    expect(afterimage.textContent).toBe('11')
    expect(animations.last.keyframes.at(-1)).toMatchObject({ opacity: 0, transform: 'scale(1.5)' })
  })

  it('動きを減らす設定なら、数字を置き換えるだけにする', async () => {
    const { card, face, animations, motion } = setup(false)
    motion.show('7', true)

    await motion.flip('9', 120)
    expect(face.textContent).toBe('9')
    motion.settle('9')

    expect(card.classList.contains('rolling')).toBe(false)
    expect(animations.created).toHaveLength(0)
  })
})
