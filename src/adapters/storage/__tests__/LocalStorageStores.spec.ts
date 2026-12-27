import { describe, expect, it } from 'vitest'
import type { SavedGuestSession, SavedRoom, SavedSolo } from '../../../application/ports/Storage'
import { rollDraft, rollId } from '../../../domain/history/__tests__/fixtures'
import { RollHistory } from '../../../domain/history/RollHistory'
import { seededRandom } from '../../../domain/outcome/__tests__/fakeRandom'
import { OutcomeGenerator } from '../../../domain/outcome/OutcomeGenerator'
import { BagMethod, HybridMethod } from '../../../domain/outcome/OutcomeMethod'
import { guest, name, openRoom } from '../../../domain/room/__tests__/fixtures'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { DiceOutcome } from '../../../domain/shared/DiceOutcome'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { RoomId } from '../../../domain/shared/RoomId'
import {
  LocalStorageGuestSession,
  LocalStoragePreferences,
  LocalStorageRoomStore,
  LocalStorageSoloStore,
} from '../LocalStorageStores'
import { MemoryStorage } from './MemoryStorage'

const PREFIX = 'p2pdice-test'

/** ゲストが参加し、2件振った履歴と、途中まで引いたバッグを持つホストの保存。 */
function savedRoom(): SavedRoom {
  const room = openRoom({ hostName: 'たろう' })
  room.join(guest(0xa), name('はなこ'))
  let history = RollHistory.empty(room.state.roomId)
  for (const n of [1, 2]) {
    const record = RollHistory.createRecord(
      history,
      rollDraft({ rollId: rollId(n), outcome: DiceOutcome.of([n, 6]) }),
    )
    history = RollHistory.apply(history, { type: 'DiceRolled', record })
  }
  const generator = new OutcomeGenerator(BagMethod.create({ setCount: 2 }), seededRandom(1))
  generator.next(DiceCount.of(2))
  generator.next(DiceCount.of(2))

  return {
    room: room.state,
    history,
    outcome: generator.snapshot(),
    invitation: { hostPeerId: 'p2pdice-host-1', inviteToken: 'secret' },
  }
}

function setup() {
  const storage = new MemoryStorage()
  const diagnostics: string[] = []
  const params = { storage, prefix: PREFIX, diagnostic: (m: string) => diagnostics.push(m) }
  let ids = 0

  return {
    storage,
    diagnostics,
    preferences: new LocalStoragePreferences({
      ...params,
      generateDeviceId: () => guest(++ids),
    }),
    rooms: new LocalStorageRoomStore(params),
    solos: new LocalStorageSoloStore(params),
    guests: new LocalStorageGuestSession(params),
  }
}

describe('端末設定（LocalStoragePreferences）', () => {
  it('初めて読むと、新しい端末 ID と既定値で作って保存する。次からは同じものを読む', () => {
    const { preferences, storage } = setup()

    const created = preferences.load()

    expect(created).toEqual({
      deviceId: guest(1),
      playerName: '',
      soundEnabled: true,
      locale: null,
      renderQuality: null,
    })
    expect([...storage.items.keys()]).toEqual([`${PREFIX}:preferences`])
    expect(preferences.load()).toEqual(created)
  })

  it('変えた設定を保存して読める', () => {
    const { preferences } = setup()
    const changed = {
      ...preferences.load(),
      playerName: 'たろう',
      soundEnabled: false,
      locale: 'en' as const,
      renderQuality: 'low' as const,
    }

    preferences.save(changed)

    expect(preferences.load()).toEqual(changed)
  })

  it('保存が壊れていたら、作り直す', () => {
    const { preferences, storage, diagnostics } = setup()
    storage.items.set(`${PREFIX}:preferences`, '{not json')

    expect(preferences.load().deviceId).toBe(guest(1))
    expect(diagnostics).toEqual(['preferences の保存が壊れている'])
  })
})

describe('ホストのルーム（LocalStorageRoomStore）', () => {
  it('保存して読むと、同じものに戻り、出目生成器も続きから作り直せる', () => {
    const { rooms, storage } = setup()
    const saved = savedRoom()

    rooms.save(saved)
    const loaded = rooms.load()

    expect(loaded).toEqual(saved)
    expect([...storage.items.keys()]).toEqual([`${PREFIX}:room`])
    expect(OutcomeGenerator.restore(loaded!.outcome).bagRemainingCount).toBe(70)
  })

  it('消すと、保存がなくなる', () => {
    const { rooms } = setup()
    rooms.save(savedRoom())

    rooms.clear()

    expect(rooms.load()).toBeNull()
  })

  it.each<[string, (saved: SavedRoom) => unknown]>([
    [
      '履歴の連鎖ハッシュが合わない',
      (saved) => ({
        ...saved,
        history: {
          ...saved.history,
          records: [
            { ...saved.history.records[0]!, outcome: DiceOutcome.of([6, 6]) },
            saved.history.records[1]!,
          ],
        },
      }),
    ],
    [
      '別のルームの履歴',
      (saved) => ({
        ...saved,
        history: RollHistory.empty(RoomId.of('0000000f-0000-4000-8000-000000000099')),
      }),
    ],
    [
      'バッグの中身の番号が範囲外',
      (saved) => ({
        ...saved,
        outcome: { ...saved.outcome, bag: { diceCount: 2, remaining: [36] } },
      }),
    ],
    [
      'バッグの設定が範囲外',
      (saved) => ({
        ...saved,
        outcome: {
          method: { kind: 'bag', setCount: 0, refillThreshold: 0, refillSetCount: 1 },
          bag: null,
        },
      }),
    ],
    [
      'ハイブリッドの割合が範囲外',
      (saved) => ({
        ...saved,
        outcome: { method: { ...HybridMethod.create(), bagPercent: 101 }, bag: null },
      }),
    ],
    ['招待がない', (saved) => ({ ...saved, invitation: { hostPeerId: '', inviteToken: '' } })],
  ])('中身が正しくなければ読まない: %s', (_, tamper) => {
    const { rooms, storage, diagnostics } = setup()
    storage.items.set(`${PREFIX}:room`, JSON.stringify({ version: 1, data: tamper(savedRoom()) }))

    expect(rooms.load()).toBeNull()
    expect(diagnostics).toEqual(['room の保存の中身が正しくない'])
  })

  it('形式の版が違えば読まない', () => {
    const { rooms, storage, diagnostics } = setup()
    storage.items.set(`${PREFIX}:room`, JSON.stringify({ version: 2, data: savedRoom() }))

    expect(rooms.load()).toBeNull()
    expect(diagnostics).toEqual(['room の保存の形式が違う'])
  })

  it('書けなくても例外を投げない', () => {
    const { rooms, storage, diagnostics } = setup()
    storage.failWrites = true

    rooms.save(savedRoom())

    expect(rooms.load()).toBeNull()
    expect(diagnostics[0]).toMatch(/^room を保存できなかった/)
  })
})

/** 1件振った履歴を持つソロの保存。 */
function savedSolo(): SavedSolo {
  const room = openRoom({ solo: true, hostName: 'たろう' })
  const record = RollHistory.createRecord(
    RollHistory.empty(room.state.roomId),
    rollDraft({ rollId: rollId(1), outcome: DiceOutcome.of([3, 4]) }),
  )

  return {
    room: room.state,
    history: RollHistory.apply(RollHistory.empty(room.state.roomId), {
      type: 'DiceRolled',
      record,
    }),
    outcome: new OutcomeGenerator(
      HybridMethod.create({ bagPercent: 40 }),
      seededRandom(1),
    ).snapshot(),
  }
}

describe('ソロ（LocalStorageSoloStore）', () => {
  it('保存して読むと、同じものに戻る。キーはホストの保存と別', () => {
    const { solos, rooms, storage } = setup()
    const saved = savedSolo()

    solos.save(saved)

    expect(solos.load()).toEqual(saved)
    expect([...storage.items.keys()]).toEqual([`${PREFIX}:solo`])
    expect(rooms.load()).toBeNull()
  })

  it.each<[string, (saved: SavedSolo) => unknown]>([
    ['ソロではないルーム', (saved) => ({ ...saved, room: { ...saved.room, solo: false } })],
    [
      '別のルームの履歴',
      (saved) => ({
        ...saved,
        history: RollHistory.empty(RoomId.of('0000000f-0000-4000-8000-000000000099')),
      }),
    ],
  ])('中身が正しくなければ読まない: %s', (_, tamper) => {
    const { solos, storage, diagnostics } = setup()
    storage.items.set(`${PREFIX}:solo`, JSON.stringify({ version: 1, data: tamper(savedSolo()) }))

    expect(solos.load()).toBeNull()
    expect(diagnostics).toEqual(['solo の保存の中身が正しくない'])
  })
})

describe('ゲストのセッション（LocalStorageGuestSession）', () => {
  it('保存して読む・消す', () => {
    const { guests, storage } = setup()
    const { room, history, invitation } = savedRoom()
    const session: SavedGuestSession = {
      invitation,
      room,
      history,
      hostSessionId: HostSessionId.of(7),
      ready: true,
    }

    guests.save(session)
    expect(guests.load()).toEqual(session)
    expect([...storage.items.keys()]).toEqual([`${PREFIX}:guest`])

    guests.clear()
    expect(guests.load()).toBeNull()
  })
})

describe('保存のキーの接頭辞（07 の 4.2）', () => {
  it('空にはできない', () => {
    expect(() => new LocalStorageRoomStore({ storage: new MemoryStorage(), prefix: ' ' })).toThrow()
  })

  it('接頭辞が違えば、別の保存として扱う', () => {
    const storage = new MemoryStorage()
    new LocalStorageRoomStore({ storage, prefix: 'a' }).save(savedRoom())

    expect(new LocalStorageRoomStore({ storage, prefix: 'b' }).load()).toBeNull()
  })
})
