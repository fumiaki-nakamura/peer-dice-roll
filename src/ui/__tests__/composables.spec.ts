import { afterEach, describe, expect, it, vi } from 'vitest'
import { type EffectScope, effectScope } from 'vue'
import { FakeNetwork } from '../../adapters/peerjs/__tests__/fakePeerJs'
import {
  PAGE,
  createDevice,
  disposeDevices,
  guestSessionOf,
  hostSessionOf,
} from '../../app/__tests__/testDevice'
import type { AppContext } from '../../app/AppContext'
import { TransportError } from '../../application/ports/Transport'
import { DomainError } from '../../domain/shared/DomainError'
import { roomActions, run } from '../composables/roomActions'
import { useMode, useRoomView } from '../composables/useRoom'
import { en } from '../i18n/en'
import { createAppI18n, ensureMessages, loadMessages, resolveLocale } from '../i18n/index'
import { ja } from '../i18n/ja'

const scopes: EffectScope[] = []

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop()
  }
  disposeDevices()
})

/** その端末の、画面の状態（Vue の状態）。 */
function viewOf(context: AppContext) {
  const scope = effectScope()
  scopes.push(scope)

  return scope.run(() => {
    const mode = useMode(context)

    return { mode, view: useRoomView(mode) }
  })!
}

describe('useMode / useRoomView', () => {
  it('ソロ: 準備ができたら振れ、最後のロールと履歴が画面の状態に入る', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1 })
    const { mode, view } = viewOf(context)
    expect(mode.value.kind).toBe('solo')
    expect(view.value.room?.solo).toBe(true)

    // 起動（start）でソロの軌跡の準備が始まる
    await context.start(PAGE)
    await vi.waitFor(() => expect(view.value.ready).toBe(true))
    const playerId = view.value.room!.players[0]!.playerId
    expect(await roomActions(mode.value).roll(playerId)).toEqual({ ok: true })

    expect(view.value.lastRoll?.playerId).toBe(playerId)
    expect(view.value.history?.records).toHaveLength(1)
  })

  it('モードが変わったら付け替える: ルームを開くとホストの状態になる', async () => {
    const { context } = createDevice(new FakeNetwork(), { id: 1, name: 'たろう' })
    const { mode, view } = viewOf(context)

    await context.openRoom()

    expect(mode.value.kind).toBe('host')
    expect(view.value.room?.solo).toBe(false)
    expect(view.value.room?.phase).toBe('lobby')
    hostSessionOf(context).service.addPlayer()
    expect(view.value.room?.players.map((p) => p.name)).toEqual(['たろう', 'たろう(2)'])
  })

  it('ゲスト: 状態・複製・準備中かどうかが画面の状態に入り、操作はホストに送る', async () => {
    const network = new FakeNetwork()
    const host = createDevice(network, { id: 1, name: 'たろう' })
    const guest = createDevice(network, { id: 2, name: 'はなこ' })
    const hostSession = await host.context.openRoom()
    const { mode, view } = viewOf(guest.context)

    await guest.context.joinRoom(hostSession.invitation!)
    await vi.waitFor(() => expect(view.value.guestStatus).toEqual({ kind: 'joined' }))
    await vi.waitFor(() => expect(view.value.ready).toBe(true))
    expect(mode.value.kind).toBe('guest')

    const actions = roomActions(mode.value)
    expect(await actions.addPlayer()).toEqual({ ok: true })
    await vi.waitFor(() => expect(view.value.room).toEqual(hostSession.service.roomState))
    expect(await actions.roll(view.value.room!.players[1]!.playerId)).toEqual({
      ok: false,
      code: 'GAME_NOT_STARTED',
    })
    expect(await actions.startGame()).toEqual({ ok: false, code: 'FORBIDDEN' })

    expect(await actions.leave()).toEqual({ ok: true })
    await vi.waitFor(() =>
      expect(view.value.guestStatus).toMatchObject({ kind: 'ended', reason: 'left' }),
    )
    expect(guestSessionOf(guest.context).client.status.kind).toBe('ended')
  })
})

describe('run（操作の結果をコードにする）', () => {
  it('ドメインの拒否・コマンドの拒否・通信の失敗をコードにする', async () => {
    expect(await run(() => {})).toEqual({ ok: true })
    expect(await run(() => Promise.resolve({ ok: false, reason: 'NOT_YOUR_TURN' }))).toEqual({
      ok: false,
      code: 'NOT_YOUR_TURN',
    })
    expect(
      await run(() => {
        throw new DomainError('INVALID_NAME', '')
      }),
    ).toEqual({ ok: false, code: 'INVALID_NAME' })
    expect(
      await run(() => Promise.reject(new TransportError('rejected', '', 'INVALID_TOKEN'))),
    ).toEqual({ ok: false, code: 'INVALID_TOKEN' })
    expect(await run(() => Promise.reject(new TransportError('timeout', '')))).toEqual({
      ok: false,
      code: 'connectFailed',
    })
  })

  it('それ以外の例外（不具合）は投げ直す', async () => {
    await expect(
      run(() => {
        throw new Error('不具合')
      }),
    ).rejects.toThrow('不具合')
  })
})

describe('表示の言語（07 の 4.6）', () => {
  it('選んだ言語があればそれ、なければブラウザの言語が日本語なら日本語、それ以外は英語', () => {
    expect(resolveLocale('en', ['ja-JP'])).toBe('en')
    expect(resolveLocale(null, ['ja-JP', 'en-US'])).toBe('ja')
    expect(resolveLocale(null, ['en-US', 'ja'])).toBe('ja')
    expect(resolveLocale(null, ['fr-FR'])).toBe('en')
  })

  it('英語の文言は、日本語と同じキーを持ち、どれも空でない', () => {
    const leaves = (messages: object, prefix = ''): [string, unknown][] =>
      Object.entries(messages).flatMap(([key, value]) =>
        typeof value === 'object' && value !== null
          ? leaves(value, `${prefix}${key}.`)
          : [[`${prefix}${key}`, value]],
      )

    expect(leaves(en).map(([key]) => key)).toEqual(leaves(ja).map(([key]) => key))
    expect(leaves(en).every(([, value]) => typeof value === 'string' && value !== '')).toBe(true)
  })

  it('英語の数を含む文言は、1なら単数形にする。日本語は数によらず同じ', () => {
    const english = createAppI18n('en', en).global
    expect(english.t('connection.devices', { count: 1 }, 1)).toBe('1 device')
    expect(english.t('connection.devices', { count: 2 }, 2)).toBe('2 devices')
    expect(english.t('stats.total', { count: 1, dice: '2 dice' }, 1)).toBe(
      'From 1 roll with 2 dice',
    )
    expect(
      english.t('stats.total', { count: 3, dice: english.t('stats.dice', { count: 1 }, 1) }, 3),
    ).toBe('From 3 rolls with 1 die')

    const japanese = createAppI18n('ja', ja).global
    expect(japanese.t('connection.devices', { count: 1 }, 1)).toBe('1台')
    expect(japanese.t('stats.total', { count: 3, dice: 'ダイス2個' }, 3)).toBe(
      'ダイス2個で振った 3 回の記録から',
    )
  })

  it('最初は起動時の言語の文言だけを持ち、ほかの言語は切り替える前に読み込む。読み込むのは1回だけ', async () => {
    expect(await loadMessages('ja')).toBe(ja)
    expect(await loadMessages('en')).toBe(en)

    const i18n = createAppI18n('ja', ja).global
    expect(i18n.availableLocales).toEqual(['ja'])
    const load = vi.fn(loadMessages)

    await ensureMessages(i18n, 'en', load)
    await ensureMessages(i18n, 'en', load)
    await ensureMessages(i18n, 'ja', load)

    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledWith('en')
    i18n.locale.value = 'en'
    expect(i18n.t('roll.roll')).toBe(en.roll.roll)
  })
})
