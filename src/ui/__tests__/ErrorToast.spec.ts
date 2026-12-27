// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ErrorToast from '../components/ErrorToast.vue'
import { createAppI18n } from '../i18n'
import { ja } from '../i18n/ja'

describe('ErrorToast（07 の U-10）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const mountToast = () =>
    mount(ErrorToast, {
      props: { message: '接続できませんでした' },
      global: { plugins: [createAppI18n('ja', ja)] },
    })

  it('×で閉じられ、何もしなければ8秒で消える', async () => {
    const wrapper = mountToast()
    expect(wrapper.attributes('role')).toBe('alert')

    vi.advanceTimersByTime(7_999)
    expect(wrapper.emitted('close')).toBeUndefined()
    vi.advanceTimersByTime(1)
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.find('.close-toast').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('触れている間は消えず、離れたら数え直す', async () => {
    const wrapper = mountToast()
    await wrapper.trigger('pointerenter')
    vi.advanceTimersByTime(60_000)
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.trigger('pointerleave')
    vi.advanceTimersByTime(8_000)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
