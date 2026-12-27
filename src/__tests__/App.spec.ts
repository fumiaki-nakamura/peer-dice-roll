// @vitest-environment happy-dom
import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeNetwork } from '../adapters/peerjs/__tests__/fakePeerJs'
import {
  createDevice,
  disposeDevices,
  guestSessionOf,
  hostSessionOf,
} from '../app/__tests__/testDevice'
import type { AppContext } from '../app/AppContext'
import App from '../App.vue'
import { Invitation } from '../application/invitation'
import type {
  AppInstaller,
  AppUpdates,
  FileSaver,
  NetworkStatus,
  QrScanner,
} from '../application/ports/Platform'
import type { StagePlayer, StageSound, StageSurface } from '../application/ports/Stage'
import { BagMethod } from '../domain/outcome/OutcomeMethod'
import { DiceOutcome } from '../domain/shared/DiceOutcome'
import { uiServicesKey } from '../ui/context'
import { createAppI18n } from '../ui/i18n'
import { ja } from '../ui/i18n/ja'

/*
 * 画面を組み立てて操作するテスト（happy-dom の上）。テンプレートが実行時に動くことと、主な操作の流れを確かめる。
 */

const wrappers: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    wrapper.unmount()
  }
  disposeDevices()
})

function mountApp(
  context: AppContext,
  options: {
    scan?: QrScanner['scan']
    updates?: AppUpdates
    network?: NetworkStatus
    installer?: AppInstaller
  } = {},
) {
  const clipboard = { writeText: vi.fn(async () => true) }
  const files: FileSaver = { save: vi.fn(async () => true) }
  // happy-dom には WebGL がないので、描画先は記録するだけの偽物にする
  const stage: StageSurface = {
    attach: vi.fn(),
    detach: vi.fn(),
    resize: vi.fn(),
    orbit: vi.fn(),
    showDice: vi.fn(),
    setQuality: vi.fn(),
  }
  const sound: StageSound = { setEnabled: vi.fn() }
  const share = { available: true, share: vi.fn(async () => 'shared' as const) }
  const qrScanner = { available: true, scan: vi.fn(options.scan ?? (async () => null)) }
  const updates: AppUpdates = options.updates ?? {
    available: false,
    subscribe: () => () => {},
    apply: vi.fn(async () => {}),
    refresh: vi.fn(async () => false),
  }
  const network: NetworkStatus = options.network ?? { online: true, subscribe: () => () => {} }
  const installer: AppInstaller = options.installer ?? {
    guide: 'none',
    subscribe: () => () => {},
    prompt: async () => false,
  }
  const wrapper = mount(App, {
    global: {
      plugins: [createAppI18n('ja', ja)],
      provide: {
        [uiServicesKey as symbol]: {
          context,
          clipboard,
          files,
          share,
          qrScanner,
          updates,
          network,
          installer,
          stage,
          sound,
          estimatedQuality: 'standard',
        },
      },
    },
  })
  wrappers.push(wrapper)

  return { wrapper, clipboard, files, share, qrScanner, stage, sound }
}

function buttonWithText(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
  if (button === undefined) {
    throw new Error(`ボタンがない: ${text}（${wrapper.text()}）`)
  }

  return button
}

describe('App', () => {
  it('ソロ: 名前を入れ、準備ができたら振って、結果と履歴が出る', async () => {
    // 演出の終わりをテストで決める（すぐ終わる偽物だと、確かめる前に結果が出ることがある）
    let finish: () => void = () => {}
    const play = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const { context } = createDevice(new FakeNetwork(), { id: 1, stage: { play } })
    const { wrapper } = mountApp(context)

    await wrapper.find('form.name-form input').setValue('たろう')
    await wrapper.find('form.name-form').trigger('submit')
    expect(wrapper.text()).toContain('あなたの名前: たろう')
    expect(wrapper.text()).toContain('ソロ')

    await vi.waitFor(async () => {
      await flushPromises()
      expect(buttonWithText(wrapper, 'ダイスを振る').attributes('disabled')).toBeUndefined()
    })
    await buttonWithText(wrapper, 'ダイスを振る').trigger('click')
    await flushPromises()
    // 演出を始める前の待ち時間（Q-39）も、結果は見せない
    expect(wrapper.find('.last-roll .die-face').exists()).toBe(false)

    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
    expect(wrapper.find('.last-roll .die-face').exists()).toBe(false)
    finish()
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.last-roll .die-face').exists()).toBe(true)
    })
    expect(wrapper.find('.history li').text()).toContain('#1')
  })

  it('転がり中は結果と履歴の最新を伏せ、待機に戻るまで振れない（04 の3章）', async () => {
    let finish: () => void = () => {}
    const stage: StagePlayer = {
      play: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    }
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう', stage })
    const { wrapper } = mountApp(context)
    // 手番の制限と分けて確かめるため、誰でもいつでも振れる進行ルールにする（ソロはいつでも変えられる。R-16）
    const solo = hostSessionOf(context).service
    solo.changeDiceSettings({ ...solo.roomState.diceSettings, turnRule: 'free' })
    const rollButton = () => buttonWithText(wrapper, 'ダイスを振る')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(rollButton().attributes('disabled')).toBeUndefined()
    })

    await rollButton().trigger('click')
    await flushPromises()

    expect(wrapper.find('.last-roll').text()).toContain('転がり中')
    expect(wrapper.find('.history').text()).not.toContain('#1')
    expect(rollButton().attributes('disabled')).toBeDefined()
    // 合計カードは転がり中の見た目（上面の合計は、描いていないので出ない）
    expect(wrapper.find('.sum-card').classes()).toContain('rolling')
    expect(wrapper.find('.sum-card .face').text()).toBe('')

    finish()
    await flushPromises()
    expect(wrapper.find('.last-roll .die-face').exists()).toBe(true)
    expect(wrapper.find('.history li').text()).toContain('#1')
    // 合計カードは、ロールの合計で確定する
    const record = solo.historyState.records.at(-1)!
    // 出目は目の絵で示し、読み上げでは数で伝える（07 の U-3）
    const faces = wrapper.findAll('.last-roll .die-face')
    expect(faces.map((face) => Number(face.attributes('data-face')))).toEqual(record.outcome.faces)
    expect(faces[0]!.attributes('aria-label')).toBe(`${record.outcome.faces[0]} の目`)
    expect(wrapper.findAll('.history li .die-face')).toHaveLength(record.outcome.faces.length)
    expect(wrapper.find('.sum-card').classes()).not.toContain('rolling')
    expect(wrapper.find('.sum-card .face').text()).toBe(String(DiceOutcome.sum(record.outcome)))
    // 確定表示の間も、まだ振れない
    expect(rollButton().attributes('disabled')).toBeDefined()

    await vi.waitFor(
      async () => {
        await flushPromises()
        expect(rollButton().attributes('disabled')).toBeUndefined()
      },
      { timeout: 3000 },
    )
  })

  it('3D のキャンバスを描画先につなぎ、置いておくダイスの数を伝える。画面から消えたら外す', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper, stage } = mountApp(context)
    await flushPromises()

    const canvas = wrapper.find('canvas.dice-stage')
    expect(stage.attach).toHaveBeenCalledWith(canvas.element)
    const diceCount = hostSessionOf(context).service.roomState.diceSettings.diceCount
    // まだ振っていないので、見せる出目はない
    expect(stage.showDice).toHaveBeenLastCalledWith(diceCount, null)

    await canvas.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 })
    await canvas.trigger('pointermove', { pointerId: 1, clientX: 25, clientY: 4 })
    expect(stage.orbit).toHaveBeenCalledWith(15, -6)

    wrapper.unmount()
    wrappers.splice(wrappers.indexOf(wrapper), 1)
    expect(stage.detach).toHaveBeenCalled()
  })

  it('効果音の ON/OFF を切り替えて、端末設定に保存する（UC-20）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper, sound } = mountApp(context)
    const toggle = wrapper.find('button.sound-toggle')
    const initial = context.preferences.load().soundEnabled
    expect(toggle.attributes('aria-pressed')).toBe(String(initial))

    await toggle.trigger('click')

    expect(context.preferences.load().soundEnabled).toBe(!initial)
    expect(sound.setEnabled).toHaveBeenLastCalledWith(!initial)
    expect(toggle.attributes('aria-pressed')).toBe(String(!initial))
    expect(toggle.attributes('aria-label')).toBe('効果音')
  })

  it('描画の品質を選んで端末設定に保存し、描画に伝えてキャンバスを作り直す。自動に戻せる（Q-42）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper, stage } = mountApp(context)
    await flushPromises()
    const firstCanvas = wrapper.find('canvas.dice-stage').element

    await wrapper.find('button.preferences-toggle').trigger('click')
    const select = wrapper.find('.preferences select.quality')
    expect((select.element as HTMLSelectElement).value).toBe('')
    expect(select.findAll('option')[0]!.text()).toBe('自動（標準）')

    await select.setValue('low')
    expect(context.preferences.load().renderQuality).toBe('low')
    expect(stage.setQuality).toHaveBeenLastCalledWith('low')
    // アンチエイリアスを変えるため、キャンバスを作り直してつなぎ直す
    const secondCanvas = wrapper.find('canvas.dice-stage').element
    expect(secondCanvas).not.toBe(firstCanvas)
    expect(stage.attach).toHaveBeenLastCalledWith(secondCanvas)

    await select.setValue('')
    expect(context.preferences.load().renderQuality).toBeNull()
    expect(stage.setQuality).toHaveBeenLastCalledWith('standard')
  })

  it('ソロで名前を変えたら、主プレイヤーの名前も変える（ソロは保存から続くため）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1 })
    const { wrapper } = mountApp(context)
    await flushPromises()
    expect(hostSessionOf(context).service.roomState.players.map((p) => p.name)).toEqual([
      'プレイヤー',
    ])

    await wrapper.find('form.name-form input').setValue('たろう')
    await wrapper.find('form.name-form').trigger('submit')
    await flushPromises()

    expect(hostSessionOf(context).service.roomState.players.map((p) => p.name)).toEqual(['たろう'])
  })

  it('通信の機能がないブラウザでは、ルームを開く・参加するを出さず、対戦できないと伝える（07 の 4.4）', async () => {
    const { context } = createDevice(new FakeNetwork(), {
      id: 1,
      name: 'たろう',
      canConnect: false,
    })
    const { wrapper } = mountApp(context)
    await flushPromises()

    expect(wrapper.find('.entry').exists()).toBe(false)
    expect(wrapper.find('.unsupported').text()).toContain('このブラウザでは対戦できません')
    // ソロは使える
    expect(buttonWithText(wrapper, 'ダイスを振る').exists()).toBe(true)
  })

  it('通信の機能があるブラウザでは、対戦できないとは伝えない', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    await flushPromises()

    expect(wrapper.find('.entry').exists()).toBe(true)
    expect(wrapper.find('.unsupported').exists()).toBe(false)
  })

  it('新しい版があれば更新のアイコンを出し、押したら更新する。ゲーム中は出さない（07 の 4.5）', async () => {
    const network = new FakeNetwork()
    const { context } = createDevice(network, { id: 1, name: 'たろう' })
    let notify: () => void = () => {}
    const updates = {
      available: false,
      subscribe: (listener: () => void) => {
        notify = listener
        return () => {}
      },
      apply: vi.fn(async () => {}),
      refresh: vi.fn(async () => false),
    }
    const { wrapper } = mountApp(context, { updates })
    await flushPromises()
    expect(wrapper.find('button.update').exists()).toBe(false)

    updates.available = true
    notify()
    await flushPromises()
    // ソロでは更新できる
    await wrapper.find('button.update').trigger('click')
    expect(updates.apply).toHaveBeenCalled()

    // ルームのゲーム開始前は出し、ゲーム中は出さない（再読み込みで遊んでいる最中に切れるため）
    const hostSession = await context.openRoom()
    await flushPromises()
    expect(wrapper.find('button.update').exists()).toBe(true)
    hostSession.service.startGame()
    await flushPromises()
    expect(wrapper.find('button.update').exists()).toBe(false)
  })

  it('オフラインの間は、ルームを開く・参加するを押せず、理由を出す（07 の 4.5）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    let notify: () => void = () => {}
    const network = {
      online: false,
      subscribe: (listener: () => void) => {
        notify = listener
        return () => {}
      },
    }
    const { wrapper } = mountApp(context, { network })
    await flushPromises()

    expect(buttonWithText(wrapper, 'ルームを開く').attributes('disabled')).toBeDefined()
    expect(buttonWithText(wrapper, '参加').attributes('disabled')).toBeDefined()
    expect(wrapper.find('button.scan-qr').attributes('disabled')).toBeDefined()
    expect(wrapper.find('.offline').text()).toContain('オフライン')
    // ソロは使える
    expect(buttonWithText(wrapper, 'ダイスを振る').exists()).toBe(true)

    network.online = true
    notify()
    await flushPromises()
    expect(buttonWithText(wrapper, 'ルームを開く').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.offline').exists()).toBe(false)
  })

  it('版が違うと断られたら、新しい版を確かめて読み込み直す。読み込み直したばかりなら理由を出す（07 の 4.5）', async () => {
    const network = new FakeNetwork()
    const host = createDevice(network, { id: 1, name: 'たろう', protocolVersion: 'old' })
    const inviteUrl = (await host.context.openRoom()).inviteUrl()!
    const { context } = createDevice(network, { id: 2, name: 'はなこ' })
    const refresh = vi.fn(async () => true)
    const { wrapper } = mountApp(context, {
      updates: { available: false, subscribe: () => () => {}, apply: async () => {}, refresh },
    })
    await flushPromises()
    const joinWith = async () => {
      await wrapper.find('form.join input').setValue(inviteUrl)
      await wrapper.find('form.join').trigger('submit')
    }

    await joinWith()
    await vi.waitFor(async () => {
      await flushPromises()
      expect(refresh).toHaveBeenCalledTimes(1)
    })
    expect(wrapper.find('.overlay').text()).toContain('新しい版を確かめて')

    // 読み込み直したばかりで、もう読み込み直さないときは、理由を出してソロに戻れるようにする
    await buttonWithText(wrapper, 'ソロに戻る').trigger('click')
    refresh.mockResolvedValueOnce(false)
    await joinWith()
    await vi.waitFor(async () => {
      await flushPromises()
      expect(refresh).toHaveBeenCalledTimes(2)
      expect(wrapper.find('.overlay').text()).toContain('版が違います')
    })
  })

  it('インストールのアイコン: 出せるならブラウザの画面を出し、iOS なら手順を案内する（07 の 4.5）', async () => {
    const prompt = vi.fn(async () => true)
    const android = mountApp(createDevice(new FakeNetwork(), { id: 1 }).context, {
      installer: { guide: 'prompt', subscribe: () => () => {}, prompt },
    })
    await android.wrapper.find('button.install').trigger('click')
    expect(prompt).toHaveBeenCalled()

    const ios = mountApp(createDevice(new FakeNetwork(), { id: 2 }).context, {
      installer: { guide: 'ios', subscribe: () => () => {}, prompt: async () => false },
    })
    await ios.wrapper.find('button.install').trigger('click')
    expect(ios.wrapper.find('.install-guide').text()).toContain('ホーム画面に追加')
    // 手順ごとに、押すものを図で示す。図は文の補足なので読み上げない
    const figures = ios.wrapper.findAll('.install-guide .figure')
    expect(figures.map((figure) => figure.find('.target').text())).toEqual([
      '共有',
      'ホーム画面に追加',
      '追加',
    ])
    expect(figures.every((figure) => figure.attributes('aria-hidden') === 'true')).toBe(true)
    await ios.wrapper.find('.install-guide .close').trigger('click')
    expect(ios.wrapper.find('.install-guide').exists()).toBe(false)

    // 案内しないときは、アイコンを出さない
    const installed = mountApp(createDevice(new FakeNetwork(), { id: 3 }).context)
    expect(installed.wrapper.find('button.install').exists()).toBe(false)
  })

  it('表示の言語を選んで端末設定に保存し、すぐに切り替える。自動に戻せる（UC-42）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    await flushPromises()
    await wrapper.find('button.preferences-toggle').trigger('click')
    const select = wrapper.find('.preferences select.locale')
    // 言語の名前は、その言語で書く
    expect(select.findAll('option').map((option) => option.text())).toEqual([
      '自動（English）',
      '日本語',
      'English',
    ])

    // 英語は、選んだときに読み込む（07 の 4.6）
    expect(wrapper.vm.$i18n.availableLocales).toEqual(['ja'])
    await select.setValue('en')
    expect(context.preferences.load().locale).toBe('en')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.text()).toContain('Roll the dice')
    })
    expect(document.documentElement.lang).toBe('en')

    await select.setValue('ja')
    expect(wrapper.text()).toContain('ダイスを振る')

    // 自動はブラウザの言語に従う（テストの環境は英語）
    await select.setValue('')
    expect(context.preferences.load().locale).toBeNull()
    expect(wrapper.text()).toContain('Roll the dice')
  })

  it('履歴の公開は既定で「ゲームを終えるまで隠す」。ゲーム中は履歴を隠し、いま振った結果は見せる（UC-38・R-27）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    await flushPromises()
    // ソロでは選べない
    expect(wrapper.find('select.history-visibility').exists()).toBe(false)

    const hostSession = await context.openRoom()
    await flushPromises()
    expect((wrapper.find('select.history-visibility').element as HTMLSelectElement).value).toBe(
      'afterGame',
    )
    expect(hostSession.service.roomState.historyVisibility).toBe('afterGame')

    await vi.waitFor(() => expect(hostSession.service.isReady).toBe(true))
    hostSession.service.startGame()
    hostSession.service.roll(hostSession.service.roomState.players[0]!.playerId)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.last-roll .die-face').exists()).toBe(true)
    })
    expect(wrapper.find('.history-hidden').text()).toContain('ゲームを終えるまで')
    expect(wrapper.find('.history').exists()).toBe(false)
    expect(wrapper.find('.stats').exists()).toBe(false)
    // ゲーム中は変えられないので、欄を出さない
    expect(wrapper.find('select.history-visibility').exists()).toBe(false)

    hostSession.service.endGame()
    await flushPromises()
    expect(wrapper.find('.history-hidden').exists()).toBe(false)
    expect(wrapper.find('.history li').text()).toContain('#1')
    // 統計はふだん出さず、「統計」を押したら重ねて出す（UC-11）
    await wrapper.find('.tab-history').trigger('click')
    expect(wrapper.find('.stats').exists()).toBe(false)
    await wrapper.find('.history .open-stats').trigger('click')
    expect(wrapper.find('.stats .readout').text()).toContain('1 回')
    await wrapper.find('.stats-dialog').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.stats').exists()).toBe(false)
    expect(wrapper.find('.history').isVisible()).toBe(true)
    // 履歴を閉じたら、統計も閉じる
    await wrapper.find('.history .open-stats').trigger('click')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.find('.stats').exists()).toBe(false)
  })

  it('出目方式を選べる。バッグならパラメータを変えられ、ダイス数は4個まで（UC-14・UC-13）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    await flushPromises()
    const solo = hostSessionOf(context)

    // 5個以上ではバッグにできない
    await wrapper.find('.settings select').setValue('6')
    await wrapper.find('select.outcome-method').setValue('bag')
    expect(wrapper.find('.room-panel .error').text()).toContain('ダイス4個まで')
    expect(solo.outcomeMethod.kind).toBe('uniform')

    await wrapper.find('.settings select').setValue('2')
    await wrapper.find('select.outcome-method').setValue('bag')
    expect(solo.outcomeMethod).toEqual({
      kind: 'bag',
      setCount: 1,
      refillThreshold: 0,
      refillSetCount: 1,
    })
    expect(
      wrapper
        .find('.settings select')
        .findAll('option')
        .map((option) => option.text()),
    ).toEqual(['1', '2', '3', '4'])

    // 範囲の外は端に収める
    await wrapper.find('input.bag-set-count').setValue('250')
    expect(solo.outcomeMethod).toMatchObject({ setCount: 100 })
    expect((wrapper.find('input.bag-set-count').element as HTMLInputElement).value).toBe('100')

    // 「ランダム＋バッグ」（ハイブリッド）は、袋の設定を引き継ぎ、割合も変えられる
    await wrapper.find('select.outcome-method').setValue('hybrid')
    expect(solo.outcomeMethod).toMatchObject({ kind: 'hybrid', bagPercent: 70, setCount: 100 })
    await wrapper.find('input.bag-percent').setValue('40')
    expect(solo.outcomeMethod).toMatchObject({ kind: 'hybrid', bagPercent: 40, setCount: 100 })
    expect(wrapper.find('.settings select').findAll('option')).toHaveLength(4)

    await wrapper.find('select.outcome-method').setValue('uniform')
    expect(solo.outcomeMethod.kind).toBe('uniform')
    expect(wrapper.find('.bag-params').exists()).toBe(false)
  })

  it('出目方式の「？」から説明を開ける。Esc では説明だけを閉じる（UC-14）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    await flushPromises()
    const tab = wrapper.findAll('nav button').find((button) => button.text() === 'ダイス設定')
    await tab!.trigger('click')
    const layer = wrapper.find('.settings').element.closest('.sheet-layer') as HTMLElement

    expect(
      wrapper
        .find('select.outcome-method')
        .findAll('option')
        .map((option) => option.text()),
    ).toEqual(['ランダム', 'バッグ', 'ランダム＋バッグ'])
    expect(wrapper.find('.outcome-help').exists()).toBe(false)
    await wrapper.find('.outcome-help-button').trigger('click')
    expect(wrapper.findAll('.outcome-help h3').map((heading) => heading.text())).toEqual([
      'ランダム',
      'バッグ',
      'ランダム＋バッグ',
      '細かい設定',
    ])

    await wrapper.find('.outcome-help').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.outcome-help').exists()).toBe(false)
    expect(layer.style.display).not.toBe('none')

    await wrapper.find('.outcome-help-button').trigger('click')
    await wrapper.find('.outcome-help .close').trigger('click')
    expect(wrapper.find('.outcome-help').exists()).toBe(false)
  })

  it('ゲストにも出目方式の種類を見せる（Q-15）', async () => {
    const network = new FakeNetwork()
    const hostSession = await createDevice(network, { id: 1, name: 'たろう' }).context.openRoom()
    const guest = createDevice(network, { id: 2, name: 'はなこ' })
    const { wrapper } = mountApp(guest.context)
    await guest.context.joinRoom(hostSession.invitation!)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.status .outcome-method').text()).toBe('出目方式: ランダム')
    })

    hostSession.changeOutcomeMethod(BagMethod.create())

    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.status .outcome-method').text()).toBe('出目方式: バッグ')
    })
    // ゲストは変えられない
    expect(wrapper.find('select.outcome-method').exists()).toBe(false)
  })

  it('ルームの中で、自分の端末のプレイヤー（複製を含む）の名前を変えられる。ほかの端末のプレイヤーは変えられない（UC-01・R-13）', async () => {
    const network = new FakeNetwork()
    const hostSession = await createDevice(network, { id: 1, name: 'たろう' }).context.openRoom()
    const guest = createDevice(network, { id: 2, name: 'はなこ' })
    const { wrapper } = mountApp(guest.context)
    await guest.context.joinRoom(hostSession.invitation!)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.players').text()).toContain('はなこ')
    })
    await buttonWithText(wrapper, 'プレイヤーを追加').trigger('click')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.players').text()).toContain('はなこ(2)')
    })
    const rows = () => wrapper.findAll('.players li')
    // 自分の端末のプレイヤーにだけ、改名のボタンを出す
    expect(rows().map((row) => row.find('button.rename').exists())).toEqual([false, true, true])

    await rows()[2]!.find('button.rename').trigger('click')
    await rows()[2]!.find('.name-form input').setValue('じろう')
    await rows()[2]!.find('.name-form').trigger('submit')

    await vi.waitFor(async () => {
      await flushPromises()
      expect(hostSession.service.roomState.players.map((p) => p.name)).toEqual([
        'たろう',
        'はなこ',
        'じろう',
      ])
    })
    expect(wrapper.find('.players .name-form').exists()).toBe(false)

    // やめたら、変えない
    await rows()[1]!.find('button.rename').trigger('click')
    await rows()[1]!.find('.name-form .cancel').trigger('click')
    expect(wrapper.find('.players .name-form').exists()).toBe(false)
  })

  it('履歴をクリップボードにコピーし、できなければ手でコピーしてもらう。CSV で保存できる（UC-39・UC-40）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper, clipboard, files } = mountApp(context)
    await flushPromises()
    // 記録がなければ出さない
    expect(wrapper.find('.history .export').exists()).toBe(false)
    const solo = hostSessionOf(context)
    await vi.waitFor(() => expect(solo.service.isReady).toBe(true))
    solo.service.roll(solo.service.roomState.players[0]!.playerId)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.history .export').exists()).toBe(true)
    })

    await wrapper.find('.history button.copy').trigger('click')
    await flushPromises()
    expect(clipboard.writeText).toHaveBeenCalledWith(
      // ソロの既定はフリーなので、ラウンドは付かない（Q-59）
      expect.stringMatching(/^#1 \d\d:\d\d プレイヤー \d, \d = \d+$/u),
    )
    expect(wrapper.find('.history button.copy').attributes('aria-label')).toBe('コピーしました')

    clipboard.writeText.mockResolvedValueOnce(false)
    await wrapper.find('.history button.copy').trigger('click')
    await flushPromises()
    expect((wrapper.find('.manual-copy textarea').element as HTMLTextAreaElement).value).toMatch(
      /^#1 /u,
    )

    await wrapper.find('.history button.csv').trigger('click')
    expect(files.save).toHaveBeenCalledWith({
      name: expect.stringMatching(/^p2p-dice-history-\d{8}-\d{4}\.csv$/u),
      type: 'text/csv;charset=utf-8',
      content: expect.stringMatching(/^\uFEFF"通し番号",/u),
    })
  })

  it('ルームでは、接続台数と接続の品質を出す。ソロでは出さない（UC-22）', async () => {
    const network = new FakeNetwork()
    const { context } = createDevice(network, { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    await flushPromises()
    expect(wrapper.find('.connection').exists()).toBe(false)

    const hostSession = await context.openRoom()
    await createDevice(network, { id: 2, name: 'はなこ' }).context.joinRoom(hostSession.invitation!)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.connection').text()).toContain('2台')
    })
    // テストでは ping を止めているので、まだ測っていない（電波の印は点線の枠だけ）
    expect(wrapper.find('.connection').attributes('aria-label')).toBe(
      '2台・接続の品質を測っています',
    )
    expect(wrapper.find('.signal').attributes('data-quality')).toBe('unknown')
    expect(wrapper.findAll('.signal span.on')).toHaveLength(0)
  })

  it('プレイヤー一覧の状態を、アイコンと読み上げ用の名前で示す。オフラインは形を変える（07 の U-2）', async () => {
    const network = new FakeNetwork()
    const { context } = createDevice(network, { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    const hostSession = await context.openRoom()
    const guest = createDevice(network, { id: 2, name: 'はなこ' })
    await guest.context.joinRoom(hostSession.invitation!)
    const rows = () => wrapper.findAll('.players li')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(rows()).toHaveLength(2)
    })

    // ホストは王冠、この端末のプレイヤーは端末の印
    expect(rows()[0]!.find('.host').attributes('aria-label')).toBe('ホスト')
    expect(rows()[0]!.find('.you').attributes('aria-label')).toBe('この端末')
    expect(rows()[1]!.find('.host').exists()).toBe(false)
    expect(rows()[1]!.find('.you').exists()).toBe(false)
    expect(rows().map((row) => row.find('.presence').attributes('aria-label'))).toEqual([
      'オンライン',
      'オンライン',
    ])

    // 手番は、矢印と行のハイライト
    hostSession.service.startGame()
    await flushPromises()
    const current = hostSession.service.roomState.players.findIndex(
      (player) => player.playerId === hostSession.service.roomState.turn?.currentPlayerId,
    )
    expect(rows().map((row) => row.classes().includes('current'))).toEqual(
      [0, 1].map((i) => i === current),
    )
    expect(rows()[current]!.find('.marker svg').attributes('aria-label')).toBe('手番')
    expect(rows()[1 - current]!.find('.marker svg').exists()).toBe(false)

    // ゲストが切れたら、形の違う印（斜線の入った丸）にする
    guestSessionOf(guest.context).dispose()
    await vi.waitFor(async () => {
      await flushPromises()
      expect(rows()[1]!.find('.presence').classes()).toContain('offline')
    })
    expect(rows()[1]!.find('.presence').attributes('aria-label')).toBe('オフライン')
    expect(rows()[1]!.find('.presence svg').classes()).toContain('lucide-circle-off')
    expect(rows()[0]!.find('.presence svg').classes()).toContain('lucide-circle')
  })

  it('ホストは、ゲーム開始前もゲーム中も、つまみのドラッグか上下キーで手番順を変えられる。ゲストにはつまみを出さない（UC-18・R-28）', async () => {
    const network = new FakeNetwork()
    const { context } = createDevice(network, { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    const hostSession = await context.openRoom()
    const guest = createDevice(network, { id: 2, name: 'はなこ' })
    const { wrapper: guestWrapper } = mountApp(guest.context)
    await guest.context.joinRoom(hostSession.invitation!)
    hostSession.service.addPlayer()
    const namesIn = (target: VueWrapper) =>
      target.findAll('.players li .name').map((name) => name.text())
    await vi.waitFor(async () => {
      await flushPromises()
      expect(namesIn(guestWrapper)).toEqual(['たろう', 'はなこ', 'たろう(2)'])
    })
    expect(guestWrapper.find('.players .reorder').exists()).toBe(false)

    /** `from` 番目のつまみを、縦に `distance` だけドラッグする。行の高さは 44px とする。 */
    const drag = async (from: number, distance: number, finish: 'pointerup' | 'pointercancel') => {
      wrapper.findAll('.players li').forEach((row, index) => {
        row.element.getBoundingClientRect = () => new DOMRect(0, index * 44, 300, 44)
      })
      const handle = wrapper.findAll('.players .reorder')[from]!
      handle.element.setPointerCapture = vi.fn()
      await handle.trigger('pointerdown', { button: 0, pointerId: 1, clientY: 0 })
      await handle.trigger('pointermove', { pointerId: 1, clientY: distance })
      expect(wrapper.findAll('.players li')[from]!.classes()).toContain('dragging')
      await handle.trigger(finish, { pointerId: 1, clientY: distance })
      await flushPromises()
      expect(wrapper.find('.players li.dragging').exists()).toBe(false)
    }

    await drag(0, 60, 'pointercancel')
    expect(namesIn(wrapper)).toEqual(['たろう', 'はなこ', 'たろう(2)'])
    await drag(2, -100, 'pointerup')
    expect(namesIn(wrapper)).toEqual(['たろう(2)', 'たろう', 'はなこ'])

    // ゲーム中も、今の手番は変えずに並び替えられる
    hostSession.service.startGame()
    await flushPromises()
    const turn = hostSession.service.roomState.turn
    await wrapper.findAll('.players .reorder')[2]!.trigger('keydown', { key: 'ArrowUp' })
    await flushPromises()
    expect(namesIn(wrapper)).toEqual(['たろう(2)', 'はなこ', 'たろう'])
    expect(hostSession.service.roomState.turn).toEqual(turn)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(namesIn(guestWrapper)).toEqual(['たろう(2)', 'はなこ', 'たろう'])
    })
  })

  it('ルームの状態の行は、項目を分けて並べ、言語に依存する区切りの記号を使わない', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    const hostSession = await context.openRoom()
    hostSession.service.changeDiceSettings({
      ...hostSession.service.roomState.diceSettings,
      turnRule: 'ordered',
    })
    hostSession.service.startGame()
    await flushPromises()

    expect(wrapper.findAll('.status > span').map((span) => span.classes()[0])).toEqual([
      'phase',
      'round',
      'current-turn',
      'connection',
      'outcome-method',
    ])
    expect(wrapper.find('.status .round').text()).toBe('ラウンド 1')
    expect(wrapper.find('.status .current-turn').text()).toBe('たろう の手番')
    expect(wrapper.find('.status').text()).not.toContain('・')
  })

  it('ping で測ったら、電波の本数で品質を出す（UC-22）', async () => {
    const network = new FakeNetwork()
    const host = createDevice(network, { id: 1, name: 'たろう', pingInterval: 20 })
    const guest = createDevice(network, { id: 2, name: 'はなこ', pingInterval: 20 })
    const { wrapper } = mountApp(guest.context)
    const hostSession = await host.context.openRoom()
    await guest.context.joinRoom(hostSession.invitation!)

    // 偽の回線はすぐに届くので、3本とも点く
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.findAll('.signal span.on')).toHaveLength(3)
    })
    expect(wrapper.find('.connection').attributes('aria-label')).toBe('2台・接続は良好です')
  })

  it('クレジットに、素材の出典と使っているライブラリを出す（UC-24）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    await flushPromises()

    await wrapper.find('button.credits-toggle').trigger('click')

    const credits = wrapper.find('.credits')
    expect(credits.text()).toContain('Rolling dices')
    expect(credits.text()).toContain('CC BY 3.0')
    expect(credits.text()).toContain('フリー素材を加工した音です')
    // 直接使っているライブラリ（ビルドで package.json から集めたもの）
    const names = credits.findAll('.libraries li').map((item) => item.text())
    expect(names.some((name) => name.startsWith('vue') && name.includes('MIT'))).toBe(true)
    expect(names.some((name) => name.startsWith('three'))).toBe(true)
    expect(credits.find('a[href$="third-party-licenses.txt"]').exists()).toBe(true)

    await wrapper.find('.credits .close').trigger('click')
    expect(wrapper.find('.credits').exists()).toBe(false)
  })

  it('保存した記録を見直せる。見直しは自分の端末だけで、終えたら待機に戻る（UC-37）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper, stage } = mountApp(context)
    await flushPromises()
    const solo = hostSessionOf(context)
    // 振るのを妨げないことを確かめるため、手番の制限のない進行ルールにする
    solo.service.changeDiceSettings({ ...solo.service.roomState.diceSettings, turnRule: 'free' })
    await vi.waitFor(() => expect(solo.service.isReady).toBe(true))
    solo.service.roll(solo.service.roomState.players[0]!.playerId)
    // 再生し終えて保存庫に移ると、見直しのボタンが出る
    await vi.waitFor(
      async () => {
        await flushPromises()
        expect(wrapper.find('.history button.review').attributes('disabled')).toBeUndefined()
      },
      { timeout: 3000 },
    )

    await wrapper.find('.tab-history').trigger('click')
    await wrapper.find('.history button.review').trigger('click')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.sheet-header .end-review').exists()).toBe(true)
    })
    expect(solo.playback.state.kind).toBe('reviewing')
    // 続けて見直せるよう、履歴は開いたまま。見直している記録に印を付ける
    const layer = wrapper.find('.history').element.closest('.sheet-layer') as HTMLElement
    expect(layer.style.display).not.toBe('none')
    expect(wrapper.find('.history li').attributes('aria-current')).toBe('true')
    // 履歴を閉じても見直しは続き、ダイスの下から終えられる
    await wrapper.find('.sheet-layer.docked .close-sheet').trigger('click')
    expect(wrapper.find('.sheet-header .end-review').exists()).toBe(false)
    expect(wrapper.find('p.reviewing').text()).toContain('#1 を見直しています')
    // 見直しは振るのを妨げない（準備ができ次第、振れる）
    await vi.waitFor(async () => {
      await flushPromises()
      expect(buttonWithText(wrapper, 'ダイスを振る').attributes('disabled')).toBeUndefined()
    })

    await wrapper.find('.reviewing button.end-review').trigger('click')
    expect(solo.playback.state.kind).toBe('idle')
    expect(wrapper.find('.reviewing').exists()).toBe(false)
    // 3D のダイスは、合計カードと同じ最後のロールの出目に戻す
    const { faces } = solo.service.historyState.records.at(-1)!.outcome
    expect(stage.showDice).toHaveBeenLastCalledWith(faces.length, faces)

    // 画面を開き直しても、最後のロールの出目で置く
    const reopened = mountApp(context)
    await flushPromises()
    expect(reopened.stage.showDice).toHaveBeenLastCalledWith(faces.length, faces)
  })

  it('アイコンだけのボタンには、読み上げ用の名前と、マウスを重ねたときの名前を付ける（07 の U-5）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context, {
      installer: { guide: 'ios', subscribe: () => () => {}, prompt: async () => false },
    })
    const hostSession = await context.openRoom()
    hostSession.service.changeHistoryVisibility('always')
    await vi.waitFor(() => expect(hostSession.service.isReady).toBe(true))
    hostSession.service.startGame()
    hostSession.service.roll(hostSession.service.roomState.players[0]!.playerId)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.history .export').exists()).toBe(true)
    })

    const icons = wrapper.findAll('button.icon')
    // 見出しの操作・名前の変更・QR・招待のコピーと共有・履歴の書き出し
    expect(icons.length).toBeGreaterThanOrEqual(8)
    for (const button of icons) {
      const label = button.attributes('aria-label')
      expect(label, button.html()).toMatch(/\S/u)
      expect(button.attributes('title')).toBe(label)
      // アイコンは読み上げない（名前で伝える）
      expect(button.find('svg').attributes('aria-hidden')).toBe('true')
    }
  })

  it('振り直し・追加のロールを指示したら、シートを閉じ、次に振るまで全端末に知らせを出す（04 の 2.1）', async () => {
    const network = new FakeNetwork()
    const { context } = createDevice(network, { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    const hostSession = await context.openRoom()
    const guest = createDevice(network, { id: 2, name: 'はなこ' })
    const { wrapper: guestWrapper } = mountApp(guest.context)
    await guest.context.joinRoom(hostSession.invitation!)
    const { service } = hostSession
    service.startGame()
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    const notices = () => [wrapper, guestWrapper].map((w) => w.find('.pending-roll').text())
    const shown = (text: string) =>
      vi.waitFor(async () => {
        await flushPromises()
        expect(notices()).toEqual([text, text])
      })
    // 前のロールの演出が終わるまでは振れない（R-26）ので、長めに待つ
    const roll = () =>
      vi.waitFor(
        async () => {
          await flushPromises()
          service.roll(service.roomState.turn!.currentPlayerId)
        },
        { timeout: 5000 },
      )
    const sheetOpen = () =>
      (wrapper.find('.players').element.closest('.sheet-layer') as HTMLElement).style.display !==
      'none'
    const press = async (selector: string) => {
      await flushPromises()
      if (!sheetOpen()) {
        const tabs = wrapper.findAll('nav button')
        await tabs.find((tab) => tab.text() === 'プレイヤー')!.trigger('click')
      }
      expect(sheetOpen()).toBe(true)
      await wrapper.find(`.controls ${selector}`).trigger('click')
      await flushPromises()
    }

    try {
      // まだ振っていなければ断られる。理由が見えるように、シートは閉じない
      await press('.extra-roll')
      expect(sheetOpen()).toBe(true)
      expect(notices()).toEqual(['', ''])

      await roll()
      // 確認で取りやめたら、何も変わらない
      confirm.mockReturnValueOnce(false)
      await press('.reroll')
      expect(sheetOpen()).toBe(true)
      expect(notices()).toEqual(['', ''])

      await press('.reroll')
      expect(sheetOpen()).toBe(false)
      await shown('取り消して振り直す')
      await roll()
      await shown('')

      await press('.extra-roll')
      expect(sheetOpen()).toBe(false)
      await shown('もう1回振る')
      await roll()
      await shown('')
    } finally {
      vi.unstubAllGlobals()
    }
  }, 15_000)

  it('取り消せない・取り違えると困る操作は、アイコンに文字を添える。振り直しと追加のロールは形の違うアイコンにする（07 の U-4）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    const hostSession = await context.openRoom()
    hostSession.service.changeDiceSettings({
      ...hostSession.service.roomState.diceSettings,
      turnRule: 'ordered',
    })
    await flushPromises()
    for (const text of ['ゲームを開始', 'ルームを閉じる', '履歴をリセット']) {
      expect(buttonWithText(wrapper, text).find('svg.lucide').exists(), text).toBe(true)
    }

    hostSession.service.startGame()
    await flushPromises()
    const reroll = wrapper.find('.controls button.reroll')
    const extra = wrapper.find('.controls button.extra-roll')
    expect(reroll.text()).toBe('取り消して振り直させる')
    expect(extra.text()).toBe('もう1回振らせる（今の結果も残す）')
    expect(reroll.find('svg').classes()).toContain('lucide-undo-2')
    expect(extra.find('svg').classes()).toContain('lucide-plus')
    expect(buttonWithText(wrapper, 'ゲームを終える').find('svg.lucide').exists()).toBe(true)
  })

  it('スマホを横にしたときに重ねる、縦向きに戻す案内を置いておく（07 の U-8。出し分けは CSS）', () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)

    const prompt = wrapper.find('.rotate-prompt')
    expect(prompt.text()).toBe('縦向きにしてお使いください')
    expect(prompt.find('svg.lucide-smartphone').exists()).toBe(true)
  })

  it('ときどき使う操作は、下のタブから開くシートにまとめる。タブには今できることだけを並べる（07 の U-9）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper } = mountApp(context)
    const tabs = () => wrapper.findAll('.tabs button').map((tab) => tab.text())
    const openSheets = () =>
      wrapper
        .findAll('.sheet-layer')
        .filter((layer) => (layer.element as HTMLElement).style.display !== 'none')
        .map((layer) => layer.find('h2').text())
    await vi.waitFor(() => expect(tabs()).toEqual(['ルーム', 'ダイス設定', '履歴']))
    expect(openSheets()).toEqual([])

    await wrapper.find('.tab-dice').trigger('click')
    expect(openSheets()).toEqual(['ダイス設定'])
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(openSheets()).toEqual([])

    // ルームを開いたら、続けて招待を渡せるよう、ルームのシートは開いたままにする
    await wrapper.find('.tab-room').trigger('click')
    await buttonWithText(wrapper, 'ルームを開く').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.invite input').exists()).toBe(true))
    await flushPromises()
    expect(openSheets()).toEqual(['ルーム'])
    expect(tabs()).toEqual(['ルーム', 'ダイス設定', 'プレイヤー', '履歴'])

    // ゲームが始まったらシートを閉じ、変えられない設定のタブを外す
    await buttonWithText(wrapper, 'ゲームを開始').trigger('click')
    await vi.waitFor(() => expect(tabs()).toEqual(['ルーム', 'プレイヤー', '履歴']))
    expect(openSheets()).toEqual([])
  })

  it('名前が不正なら、理由を出す', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1 })
    const { wrapper } = mountApp(context)

    await wrapper.find('form.name-form input').setValue('   ')
    await wrapper.find('form.name-form').trigger('submit')

    expect(wrapper.find('.name-form .error').text()).toContain('名前を入れてください')
  })

  it('ホスト: ルームを開くと招待リンクが出て、コピーでき、参加したゲストが一覧に並ぶ', async () => {
    const network = new FakeNetwork()
    const { context } = createDevice(network, { id: 1, name: 'たろう' })
    const { wrapper, clipboard } = mountApp(context)
    await flushPromises()

    await buttonWithText(wrapper, 'ルームを開く').trigger('click')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.text()).toContain('ホスト')
      expect(wrapper.find('.invite input').exists()).toBe(true)
    })
    const inviteUrl = (wrapper.find('.invite input').element as HTMLInputElement).value
    expect(Invitation.fromUrl(inviteUrl)).toEqual(hostSessionOf(context).invitation)

    await wrapper.find('.invite-panel button.copy').trigger('click')
    await flushPromises()
    expect(clipboard.writeText).toHaveBeenCalledWith(inviteUrl)
    expect(wrapper.find('.invite-panel button.copy').attributes('aria-label')).toBe(
      'コピーしました',
    )

    const guest = createDevice(network, { id: 2, name: 'はなこ' })
    await guest.context.joinRoom(Invitation.fromUrl(inviteUrl)!)
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.players').text()).toContain('はなこ')
    })
    expect(buttonWithText(wrapper, 'ゲームを開始').exists()).toBe(true)
  })

  it('ホスト: 招待の QR コードを出して拡大でき、共有の画面でリンクを渡せる（UC-04）', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { wrapper, share } = mountApp(context)
    await flushPromises()

    await buttonWithText(wrapper, 'ルームを開く').trigger('click')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.invite-panel .qr img').exists()).toBe(true)
    })
    const inviteUrl = hostSessionOf(context).inviteUrl()!
    expect(wrapper.find('.invite-panel .qr img').attributes('src')).toMatch(/^data:image\/svg\+xml/)

    await wrapper.find('.invite-panel .qr').trigger('click')
    expect(wrapper.find('.qr-overlay img').exists()).toBe(true)
    await wrapper.find('.qr-overlay').trigger('click')
    expect(wrapper.find('.qr-overlay').exists()).toBe(false)

    await wrapper.find('.invite-panel .share').trigger('click')
    await flushPromises()
    expect(share.share).toHaveBeenCalledWith({ title: 'P2Pダイス', url: inviteUrl })
    expect(wrapper.find('.invite-panel .hint').exists()).toBe(false)

    // 共有できなかったら、リンクのコピーを勧める
    share.share.mockResolvedValueOnce('failed' as never)
    await wrapper.find('.invite-panel .share').trigger('click')
    await flushPromises()
    expect(wrapper.find('.invite-panel .hint').text()).toContain('リンクをコピー')
  })

  it('QR コードで招待を読み取って参加する。招待でない QR は受け取らない（UC-05）', async () => {
    const network = new FakeNetwork()
    const hostSession = await createDevice(network, { id: 1, name: 'たろう' }).context.openRoom()
    const inviteUrl = hostSession.inviteUrl()!
    const { context } = createDevice(network, { id: 2, name: 'はなこ' })
    let accepted: ((text: string) => boolean) | null = null
    const { wrapper } = mountApp(context, {
      scan: async (_video, { accept }) => {
        accepted = accept
        return inviteUrl
      },
    })
    await flushPromises()

    await wrapper.find('button.scan-qr').trigger('click')

    await vi.waitFor(async () => {
      await flushPromises()
      expect(context.mode.kind).toBe('guest')
    })
    expect(accepted!('https://example.com/')).toBe(false)
    expect(accepted!(inviteUrl)).toBe(true)
    expect(wrapper.find('.scanner').exists()).toBe(false)
  })

  it('カメラを使えなければ、招待リンクの貼り付けを勧める', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 2, name: 'はなこ' })
    const { wrapper } = mountApp(context, {
      scan: () => Promise.reject(new DOMException('denied', 'NotAllowedError')),
    })
    await flushPromises()

    await wrapper.find('button.scan-qr').trigger('click')
    await flushPromises()

    expect(wrapper.find('.scanner .failed').text()).toContain('招待リンクを貼り付けて')
    await wrapper.find('.scanner .close').trigger('click')
    expect(wrapper.find('.scanner').exists()).toBe(false)
    expect(context.mode.kind).toBe('solo')
  })

  it('名前のない端末で招待リンクを開いたら、名前を聞き、入れたらそのまま参加する（UC-01・UC-05）', async () => {
    const network = new FakeNetwork()
    const hostSession = await createDevice(network, { id: 1, name: 'たろう' }).context.openRoom()
    const { context } = createDevice(network, { id: 2 })
    const link = Invitation.toUrl(window.location.href, hostSession.invitation!)
    window.history.replaceState(null, '', link)

    const { wrapper } = mountApp(context)
    await flushPromises()

    // 招待はアドレスバーから消し、名前を聞く。ほかの入口とソロの画面は出さない
    expect(window.location.href).toBe(Invitation.withoutInvitation(link))
    expect(wrapper.find('.pending-invite').text()).toContain('招待されたルームに参加します')
    expect(wrapper.find('.entry').exists()).toBe(false)
    expect(wrapper.find('.unsupported').exists()).toBe(false)
    expect(wrapper.find('.room-panel').exists()).toBe(false)
    expect(wrapper.find('.name-form .cancel').text()).toBe('参加しない')

    await wrapper.find('form.name-form input').setValue('はなこ')
    await wrapper.find('form.name-form').trigger('submit')

    await vi.waitFor(async () => {
      await flushPromises()
      expect(context.mode.kind).toBe('guest')
    })
    expect(wrapper.find('.pending-invite').exists()).toBe(false)
    await vi.waitFor(() =>
      expect(hostSession.service.roomState.players.map((p) => p.name)).toEqual([
        'たろう',
        'はなこ',
      ]),
    )
  })

  it('名前を聞いているときに「参加しない」を選んだら、ソロで使える', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 2 })
    window.history.replaceState(
      null,
      '',
      Invitation.toUrl(window.location.href, { hostPeerId: 'p2pdice-1', inviteToken: 'tok' }),
    )
    const { wrapper } = mountApp(context)
    await flushPromises()

    await wrapper.find('.name-form .cancel').trigger('click')

    expect(wrapper.find('.pending-invite').exists()).toBe(false)
    expect(wrapper.find('.entry').exists()).toBe(true)
    expect(context.mode.kind).toBe('solo')
    await vi.waitFor(async () => {
      await flushPromises()
      expect(buttonWithText(wrapper, 'ダイスを振る').attributes('disabled')).toBeUndefined()
    })
  })

  it('招待リンクから参加できなかったら、招待を参加の欄に残して押し直せるようにする', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 2, name: 'はなこ' })
    const link = Invitation.toUrl(window.location.href, {
      hostPeerId: 'p2pdice-nobody',
      inviteToken: 'tok',
    })
    window.history.replaceState(null, '', link)

    const { wrapper } = mountApp(context)

    await vi.waitFor(async () => {
      await flushPromises()
      expect(wrapper.find('.error').text()).toContain('接続できませんでした')
    })
    expect((wrapper.find('form.join input').element as HTMLInputElement).value).toBe(link)
    expect(context.mode.kind).toBe('solo')
  })

  it('招待リンクでないものでは参加できない', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 2, name: 'はなこ' })
    const { wrapper } = mountApp(context)

    await wrapper.find('form.join input').setValue('https://example.com/')
    await wrapper.find('form.join').trigger('submit')

    expect(wrapper.find('.error').text()).toContain('招待リンクではありません')
    expect(context.mode.kind).toBe('solo')
  })
})
