import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeNetwork } from '../../adapters/peerjs/__tests__/fakePeerJs'
import { MemoryStorage } from '../../adapters/storage/__tests__/MemoryStorage'
import {
  LocalStorageGuestSession,
  LocalStorageRoomStore,
  LocalStorageSoloStore,
} from '../../adapters/storage/LocalStorageStores'
import { InMemoryTrajectoryArchive } from '../../adapters/trajectory/InMemoryTrajectoryArchive'
import { Invitation } from '../../application/invitation'
import { RollId } from '../../domain/shared/RollId'
import { planStart } from '../AppContext'
import {
  PAGE,
  config,
  createDevice,
  disposeDevices,
  guestSessionOf,
  hostSessionOf,
} from './testDevice'

afterEach(disposeDevices)

const device = createDevice

describe('planStart（起動したときに何から始めるか）', () => {
  const store = (prefix: string) => {
    const storage = new MemoryStorage()

    return {
      storage,
      guestStore: new LocalStorageGuestSession({ storage, prefix }),
      roomStore: new LocalStorageRoomStore({ storage, prefix }),
    }
  }

  it('保存がなく、URL に招待もなければソロ', () => {
    expect(planStart({ url: PAGE, ...store('p'), hasName: true })).toEqual({ kind: 'solo' })
  })

  it('URL に招待があれば参加する（保存より優先）', () => {
    const invitation = { hostPeerId: 'p2pdice-1', inviteToken: 'tok' }

    expect(
      planStart({ url: Invitation.toUrl(PAGE, invitation), ...store('p'), hasName: true }),
    ).toEqual({ kind: 'join', invitation })
  })

  it('URL に招待があっても、名前をまだ入れていなければ、名前を聞いてから参加する（UC-01）', () => {
    const invitation = { hostPeerId: 'p2pdice-1', inviteToken: 'tok' }

    expect(
      planStart({ url: Invitation.toUrl(PAGE, invitation), ...store('p'), hasName: false }),
    ).toEqual({ kind: 'askName', invitation })
  })
})

describe('AppContext', () => {
  it('起動するとソロ。名前を入れていなければ既定の名前で、すぐに振れる', async () => {
    const network = new FakeNetwork()
    const { context } = device(network, { id: 1 })

    expect(await context.start(PAGE)).toEqual({ kind: 'solo' })
    const solo = hostSessionOf(context)
    expect(context.mode.kind).toBe('solo')
    expect(solo.service.roomState.players.map((p) => p.name)).toEqual(['プレイヤー'])

    await vi.waitFor(() => expect(solo.service.isReady).toBe(true))
    solo.service.roll(solo.service.roomState.players[0]!.playerId)
    expect(solo.service.historyState.records).toHaveLength(1)
  })

  it('ソロはリロードしても続きから。再生済みの軌跡も残り、見直せる（2026-11-07 の決定）', async () => {
    const network = new FakeNetwork()
    const archive = new InMemoryTrajectoryArchive()
    const first = device(network, { id: 1, archive })
    await first.context.start(PAGE)
    const solo = hostSessionOf(first.context)
    await vi.waitFor(() => expect(solo.service.isReady).toBe(true))
    solo.service.roll(solo.service.roomState.players[0]!.playerId)
    const record = solo.service.historyState.records[0]!
    await vi.waitFor(() => expect([...solo.playback.reviewableIds]).toEqual([record.rollId]))
    solo.dispose()

    const reloaded = device(network, { id: 1, storage: first.storage, archive })
    expect(await reloaded.context.start(PAGE)).toEqual({ kind: 'solo' })
    const resumed = hostSessionOf(reloaded.context)

    expect(resumed.service.roomState).toEqual(solo.service.roomState)
    expect(resumed.service.historyState).toEqual(solo.service.historyState)
    await vi.waitFor(() => expect([...resumed.playback.reviewableIds]).toEqual([record.rollId]))
  })

  it('新しいソロを始めたら、ゲームの開始なので再生済みの軌跡を消す（09 の6）', async () => {
    const archive = new InMemoryTrajectoryArchive()
    await archive.save(RollId.of('00000000-0000-4000-8000-0000000000aa'), new ArrayBuffer(1))
    const { context } = device(new FakeNetwork(), { id: 1, archive })

    await context.start(PAGE)

    await vi.waitFor(async () => expect(await archive.list()).toEqual([]))
  })

  it('ルームを開いて閉じたら、ソロの続きに戻る', async () => {
    const network = new FakeNetwork()
    const host = device(network, { id: 1, name: 'たろう' })
    await host.context.start(PAGE)
    const solo = hostSessionOf(host.context)
    await vi.waitFor(() => expect(solo.service.isReady).toBe(true))
    solo.service.roll(solo.service.roomState.players[0]!.playerId)
    const history = solo.service.historyState

    await host.context.openRoom()
    host.context.returnToSolo()

    expect(host.context.mode.kind).toBe('solo')
    expect(hostSessionOf(host.context).service.historyState).toEqual(history)
  })

  it('名前を入れていなければ、ルームを開けない（UC-01）', async () => {
    const { context } = device(new FakeNetwork(), { id: 1 })

    await expect(context.openRoom()).rejects.toMatchObject({ code: 'INVALID_NAME' })
    expect(context.mode.kind).toBe('solo')
  })

  it('ホストがルームを開き、ゲストが招待リンクから参加して振る', async () => {
    const network = new FakeNetwork()
    const host = device(network, { id: 1, name: 'たろう' })
    const guest = device(network, { id: 2, name: 'はなこ' })

    const hostSession = await host.context.openRoom()
    const inviteUrl = hostSession.inviteUrl()!
    expect(Invitation.fromUrl(inviteUrl)).toEqual(hostSession.invitation)

    expect(await guest.context.start(inviteUrl)).toMatchObject({ kind: 'join' })
    const guestSession = guestSessionOf(guest.context)
    await vi.waitFor(() => expect(guestSession.client.status).toEqual({ kind: 'joined' }))
    await vi.waitFor(() => expect(hostSession.service.isReady).toBe(true))
    await vi.waitFor(() => expect(guestSession.client.replica.ready).toBe(true))

    hostSession.service.startGame()
    hostSession.service.skipTurn()
    const hanako = hostSession.service.roomState.players[1]!.playerId
    expect(await guestSession.client.requestRoll(hanako)).toEqual({ ok: true })

    await vi.waitFor(() =>
      expect(guestSession.client.replica.history).toEqual(hostSession.service.historyState),
    )
  })

  it('ロールは、ホストでもゲストでも同じ経路で再生され、軌跡は保存庫に移る。ゲームの開始で保存庫は空になる（09 の5・6）', async () => {
    const network = new FakeNetwork()
    const host = device(network, { id: 1, name: 'たろう' })
    const guest = device(network, { id: 2, name: 'はなこ' })
    const hostSession = await host.context.openRoom()
    await guest.context.start(hostSession.inviteUrl()!)
    const guestSession = guestSessionOf(guest.context)
    await vi.waitFor(() => expect(hostSession.service.isReady).toBe(true))

    hostSession.service.startGame()
    const taro = hostSession.service.roomState.players[0]!.playerId
    hostSession.service.roll(taro)
    const record = hostSession.service.historyState.records.at(-1)!

    for (const session of [hostSession, guestSession]) {
      await vi.waitFor(() =>
        expect(session.playback.state).toEqual({ kind: 'settled', record, animated: true }),
      )
      await vi.waitFor(() => expect([...session.playback.reviewableIds]).toEqual([record.rollId]))
      expect(session.cache.get(record.trajectory)).toBeNull()
    }

    // 次のゲームを始めると、見直せる記録は消える
    hostSession.service.endGame()
    hostSession.service.startGame()
    for (const session of [hostSession, guestSession]) {
      await vi.waitFor(() => expect(session.playback.reviewableIds.size).toBe(0))
    }
  })

  it('ホストもゲストもリロードしたら、保存から続ける（04 の 1.2、06 の 4）', async () => {
    const network = new FakeNetwork()
    const hostArchive = new InMemoryTrajectoryArchive()
    const host = device(network, { id: 1, name: 'たろう', archive: hostArchive })
    const guest = device(network, { id: 2, name: 'はなこ' })
    const before = await host.context.openRoom()
    await guest.context.start(before.inviteUrl()!)
    await vi.waitFor(() =>
      expect(guestSessionOf(guest.context).client.status).toEqual({ kind: 'joined' }),
    )
    before.service.addPlayer()
    // ゲームを始めて1回振り、再生済みの軌跡を作っておく（リロードしても消えないことを確かめる）
    await vi.waitFor(() => expect(before.service.isReady).toBe(true))
    before.service.startGame()
    before.service.roll(before.service.roomState.players[0]!.playerId)
    const rolled = before.service.historyState.records.at(-1)!
    await vi.waitFor(() => expect([...before.playback.reviewableIds]).toEqual([rolled.rollId]))
    await vi.waitFor(() =>
      expect(guestSessionOf(guest.context).client.replica.room).toEqual(before.service.roomState),
    )

    // ゲスト、ホストの順にページを閉じる（どちらも保存は残る）
    guestSessionOf(guest.context).dispose()
    await vi.waitFor(() => expect(before.service.roomState.devices[1]?.presence).toBe('offline'))
    before.dispose()

    // ホストがページを開き直す
    const reloadedHost = device(network, { id: 1, storage: host.storage, archive: hostArchive })
    expect(await reloadedHost.context.start(PAGE)).toEqual({ kind: 'resumeHost' })
    const after = hostSessionOf(reloadedHost.context)
    expect(after.invitation).toEqual(before.invitation)
    // 起動時にソロを組み立てても、ホストの再生済みの軌跡は消さない
    await vi.waitFor(() => expect([...after.playback.reviewableIds]).toEqual([rolled.rollId]))
    expect(after.service.roomState.players.map((p) => p.name)).toEqual([
      'たろう',
      'はなこ',
      'たろう(2)',
    ])

    // ゲストもページを開き直す（URL の招待は消してある）
    const reloadedGuest = device(network, { id: 2, storage: guest.storage })
    expect(await reloadedGuest.context.start(PAGE)).toEqual({
      kind: 'resumeGuest',
      invitation: before.invitation,
    })
    const resumed = guestSessionOf(reloadedGuest.context)
    expect(resumed.resumed).toBe(true)
    await vi.waitFor(() => expect(resumed.client.status).toEqual({ kind: 'joined' }))
    expect(resumed.client.replica.room).toEqual(after.service.roomState)
  })

  it('強制退室されたゲストは保存を消し、ソロに戻れる', async () => {
    const network = new FakeNetwork()
    const host = device(network, { id: 1, name: 'たろう' })
    const guest = device(network, { id: 2, name: 'はなこ' })
    const hostSession = await host.context.openRoom()
    await guest.context.start(hostSession.inviteUrl()!)
    const guestSession = guestSessionOf(guest.context)
    await vi.waitFor(() => expect(guestSession.client.status).toEqual({ kind: 'joined' }))

    hostSession.service.kick(hostSession.service.roomState.devices[1]!.deviceId)

    await vi.waitFor(() =>
      expect(guestSession.client.status).toMatchObject({ kind: 'ended', reason: 'kicked' }),
    )
    expect(
      new LocalStorageGuestSession({ storage: guest.storage, prefix: config.storagePrefix }).load(),
    ).toBeNull()
    guest.context.returnToSolo()
    expect(guest.context.mode.kind).toBe('solo')
  })

  it('ルームを閉じたら、ホストの保存を消し、ゲストに知らせてソロに戻る', async () => {
    const network = new FakeNetwork()
    const host = device(network, { id: 1, name: 'たろう' })
    const guest = device(network, { id: 2, name: 'はなこ' })
    const hostSession = await host.context.openRoom()
    await guest.context.start(hostSession.inviteUrl()!)
    const guestSession = guestSessionOf(guest.context)
    await vi.waitFor(() => expect(guestSession.client.status).toEqual({ kind: 'joined' }))
    const modes: string[] = []
    host.context.subscribe((mode) => modes.push(mode.kind))

    host.context.returnToSolo()

    expect(modes).toEqual(['solo'])
    expect(
      new LocalStorageRoomStore({ storage: host.storage, prefix: config.storagePrefix }).load(),
    ).toBeNull()
    await vi.waitFor(() =>
      expect(guestSession.client.status).toMatchObject({ kind: 'ended', reason: 'roomClosed' }),
    )
  })

  it('ホストがいなければ、つなげずにソロのまま。ソロの軌跡の準備を始める', async () => {
    const network = new FakeNetwork()
    const simulate = vi.fn(async () => null)
    const { context } = device(network, { id: 2, name: 'はなこ', simulator: { simulate } })
    const url = Invitation.toUrl(PAGE, { hostPeerId: 'p2pdice-nobody', inviteToken: 'tok' })

    await expect(context.start(url)).rejects.toMatchObject({ code: 'not-connected' })
    expect(context.mode.kind).toBe('solo')
    await vi.waitFor(() => expect(simulate).toHaveBeenCalled())
  })

  it('招待リンクから起動してゲストになる端末は、物理シミュレーションを呼ばない（cannon-es を読み込まない。07）', async () => {
    const network = new FakeNetwork()
    const hostSession = await device(network, { id: 1, name: 'たろう' }).context.openRoom()
    const simulate = vi.fn(async () => null)
    const guest = device(network, { id: 2, name: 'はなこ', simulator: { simulate } })
    expect(simulate).not.toHaveBeenCalled()

    await guest.context.start(hostSession.inviteUrl()!)
    await vi.waitFor(() =>
      expect(guestSessionOf(guest.context).client.status).toEqual({ kind: 'joined' }),
    )

    expect(simulate).not.toHaveBeenCalled()
    // 動き始めなかったソロは、保存も残さない
    expect(
      new LocalStorageSoloStore({ storage: guest.storage, prefix: config.storagePrefix }).load(),
    ).toBeNull()
  })

  it('ホストかゲストの間だけ、画面のスリープを止める（04 の 1、Q-29）', async () => {
    const network = new FakeNetwork()
    const hostLock = { setActive: vi.fn() }
    const guestLock = { setActive: vi.fn() }
    const host = device(network, { id: 1, name: 'たろう', wakeLock: hostLock })
    const guest = device(network, { id: 2, name: 'はなこ', wakeLock: guestLock })

    await host.context.start(PAGE)
    expect(hostLock.setActive).not.toHaveBeenCalled()

    const hostSession = await host.context.openRoom()
    expect(hostLock.setActive).toHaveBeenLastCalledWith(true)

    await guest.context.start(hostSession.inviteUrl()!)
    expect(guestLock.setActive).toHaveBeenLastCalledWith(true)

    host.context.returnToSolo()
    expect(hostLock.setActive).toHaveBeenLastCalledWith(false)
    await vi.waitFor(() =>
      expect(guestSessionOf(guest.context).client.status).toMatchObject({ kind: 'ended' }),
    )
    // ルームが閉じても、ソロに戻るまではゲストのまま（モーダルを出している）
    expect(guestLock.setActive).toHaveBeenLastCalledWith(true)
    guest.context.returnToSolo()
    expect(guestLock.setActive).toHaveBeenLastCalledWith(false)
  })

  it('通信の機能がないブラウザでは、招待があってもソロのまま始め、ルームを開く・参加するは断る（07 の 4.4）', async () => {
    const network = new FakeNetwork()
    const hostSession = await device(network, { id: 1, name: 'たろう' }).context.openRoom()
    const { context } = device(network, { id: 2, name: 'はなこ', canConnect: false })

    expect(context.canConnect).toBe(false)
    expect(await context.start(hostSession.inviteUrl()!)).toEqual({ kind: 'solo' })
    expect(context.mode.kind).toBe('solo')
    expect(hostSession.service.roomState.devices).toHaveLength(1)

    await expect(context.openRoom()).rejects.toMatchObject({ code: 'not-connected' })
    await expect(context.joinRoom(hostSession.invitation!)).rejects.toMatchObject({
      code: 'not-connected',
    })
  })

  it('名前のない端末で招待を開いたら、参加もソロも始めずに名前を待つ。名前を入れたら参加できる（UC-01・UC-05）', async () => {
    const network = new FakeNetwork()
    const hostSession = await device(network, { id: 1, name: 'たろう' }).context.openRoom()
    const simulate = vi.fn(async () => null)
    const guest = device(network, { id: 2, simulator: { simulate } })

    expect(await guest.context.start(hostSession.inviteUrl()!)).toEqual({
      kind: 'askName',
      invitation: hostSession.invitation,
    })
    expect(guest.context.mode.kind).toBe('solo')
    // ソロは始めない（ゲストになるなら、物理シミュレーションもソロの保存も要らない）
    expect(simulate).not.toHaveBeenCalled()
    expect(
      new LocalStorageSoloStore({ storage: guest.storage, prefix: config.storagePrefix }).load(),
    ).toBeNull()

    guest.context.preferences.save({ ...guest.context.preferences.load(), playerName: 'はなこ' })
    await guest.context.joinRoom(hostSession.invitation!)
    await vi.waitFor(() =>
      expect(hostSession.service.roomState.players.map((p) => p.name)).toEqual([
        'たろう',
        'はなこ',
      ]),
    )
    expect(simulate).not.toHaveBeenCalled()
  })

  it('名前を聞いている途中で参加をやめたら、ソロとして動き始める', async () => {
    const network = new FakeNetwork()
    const simulate = vi.fn(async () => null)
    const { context } = device(network, { id: 2, simulator: { simulate } })
    const url = Invitation.toUrl(PAGE, { hostPeerId: 'p2pdice-1', inviteToken: 'tok' })
    expect((await context.start(url)).kind).toBe('askName')

    context.startSolo()

    await vi.waitFor(() => expect(simulate).toHaveBeenCalled())
    expect(context.mode.kind).toBe('solo')
  })

  it('名前を入れていなければ、参加もできない（UC-01）', async () => {
    const { context } = device(new FakeNetwork(), { id: 2 })

    await expect(
      context.joinRoom({ hostPeerId: 'p2pdice-1', inviteToken: 'tok' }),
    ).rejects.toMatchObject({ code: 'INVALID_NAME' })
    expect(context.mode.kind).toBe('solo')
  })
})
