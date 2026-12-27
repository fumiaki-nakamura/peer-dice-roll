import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryTrajectoryArchive } from '../../../adapters/trajectory/InMemoryTrajectoryArchive'
import { InMemoryTrajectoryCache } from '../../../adapters/trajectory/InMemoryTrajectoryCache'
import { trajectoryCodec } from '../../../adapters/trajectory/TrajectoryCodec'
import type { RollRecord } from '../../../domain/history/RollRecord'
import { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import { DiceCount } from '../../../domain/shared/DiceCount'
import { DiceOutcome } from '../../../domain/shared/DiceOutcome'
import { DieFace } from '../../../domain/shared/DieFace'
import { HostSessionId } from '../../../domain/shared/HostSessionId'
import { PlayerId } from '../../../domain/shared/PlayerId'
import { PlayerName } from '../../../domain/shared/PlayerName'
import { RollId } from '../../../domain/shared/RollId'
import { StateHash } from '../../../domain/shared/StateHash'
import { TrajectoryId } from '../../../domain/shared/TrajectoryId'
import type { TrajectoryRef } from '../../../domain/shared/TrajectoryRef'
import type { StagePlayRequest, StagePlayer } from '../../ports/Stage'
import type { TrajectoryArchive } from '../../ports/Trajectory'
import { type PlaybackState, RollPlayback } from '../RollPlayback'

const SESSION = HostSessionId.of(9)
const SETTLE_MS = 1000
const FRAME_RATE = 60
/** 軌跡の長さ（61 フレーム = 1秒）。 */
const FRAMES = 61

/** 軌跡 ID を書き込んだ、ダイス2個の軌跡（真下に落ちるだけ）。 */
function payloadOf(trajectoryId: number, seed = 1): ArrayBuffer {
  const diceCount = 2
  const positions = new Float32Array(FRAMES * diceCount * 3)
  const rotations = new Float32Array(FRAMES * diceCount * 4)
  for (let frame = 0; frame < FRAMES; frame++) {
    for (let die = 0; die < diceCount; die++) {
      const sample = frame * diceCount + die
      positions.set([die * 2 - 1, 5 - (4.5 * frame) / (FRAMES - 1), 0], sample * 3)
      rotations.set([0, 0, 0, 1], sample * 4)
    }
  }
  const { payload } = trajectoryCodec.encode({
    diceCount: DiceCount.of(diceCount),
    frameRate: FRAME_RATE,
    seed: AnimationSeed.of(seed),
    naturalFaces: [DieFace.of(1), DieFace.of(1)],
    positions,
    rotations,
    collisions: [],
  })

  return trajectoryCodec.stamp(payload, refOf(trajectoryId))
}

function refOf(trajectoryId: number): TrajectoryRef {
  return { hostSessionId: SESSION, trajectoryId: TrajectoryId.of(trajectoryId) }
}

let rollCount = 0

function recordOf(trajectoryId: number, faces: number[] = [3, 5]): RollRecord {
  rollCount++
  const player = PlayerId.of('00000000-0000-4000-8000-000000000001')
  const name = PlayerName.of('たろう')

  return {
    rollId: RollId.of(`00000000-0000-4000-8000-${rollCount.toString(16).padStart(12, '0')}`),
    sequenceNo: rollCount,
    rolledAt: 0,
    playerId: player,
    playerName: name,
    rolledBy: player,
    rolledByName: name,
    round: null,
    replaces: null,
    outcome: DiceOutcome.of(faces),
    methodKind: 'uniform',
    trajectory: refOf(trajectoryId),
    chainHash: StateHash.of('0000000000000000'),
  }
}

/** 呼ばれた依頼を記録する演出。`finish` を呼ぶか、中断されると終わる。 */
class FakeStage implements StagePlayer {
  readonly requests: StagePlayRequest[] = []
  readonly aborted: boolean[] = []
  private readonly finishers: (() => void)[] = []

  play(request: StagePlayRequest): Promise<void> {
    this.requests.push(request)
    const index = this.requests.length - 1

    return new Promise((resolve) => {
      const finish = () => {
        this.aborted[index] = request.signal?.aborted ?? false
        resolve()
      }
      this.finishers.push(finish)
      if (request.signal?.aborted === true) {
        finish()
      }
      request.signal?.addEventListener('abort', finish, { once: true })
    })
  }

  /** いちばん古い、終わっていない演出を最後まで再生したことにする。 */
  finish(): void {
    this.finishers.shift()?.()
  }
}

function setup(
  params: { startDelayMs?: number; archive?: TrajectoryArchive; stage?: StagePlayer } = {},
) {
  const cache = new InMemoryTrajectoryCache()
  const stage = (params.stage as FakeStage | undefined) ?? new FakeStage()
  const archive = params.archive ?? new InMemoryTrajectoryArchive()
  const diagnostics: string[] = []
  const playback = new RollPlayback({
    cache,
    decoder: trajectoryCodec,
    stage,
    archive,
    startDelayMs: params.startDelayMs ?? 0,
    settleMs: SETTLE_MS,
    receiveTimeoutMs: 3000,
    diagnostic: (message) => diagnostics.push(message),
  })
  const states: PlaybackState['kind'][] = []
  playback.subscribe({ state: (state) => states.push(state.kind) })

  return { cache, stage: stage as FakeStage, archive, playback, states, diagnostics }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('RollPlayback', () => {
  it('軌跡をデコードして、見せる出目と一緒に再生する。確定表示の後に待機に戻る', async () => {
    const { cache, stage, playback, states } = setup()
    cache.put(refOf(1), payloadOf(1))
    const record = recordOf(1, [3, 5])

    playback.rolled(record)
    await vi.advanceTimersByTimeAsync(0)

    expect(playback.state).toEqual({ kind: 'animating', record, topSum: null })
    expect(stage.requests).toHaveLength(1)
    expect(stage.requests[0]!.faces).toEqual([3, 5])
    expect(stage.requests[0]!.trajectory.header).toMatchObject({ ...refOf(1), diceCount: 2 })

    stage.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(playback.state).toEqual({ kind: 'settled', record, animated: true })

    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    expect(playback.state).toEqual({ kind: 'idle' })
    expect(states).toEqual(['animating', 'settled', 'idle'])
  })

  it('転がり中は、描いた姿勢の上面の合計を状態に入れる。中断した後の合計は入れない（合計カード）', async () => {
    const { cache, stage, playback } = setup()
    cache.put(refOf(1), payloadOf(1))
    cache.put(refOf(2), payloadOf(2))
    const record = recordOf(1, [3, 5])

    playback.rolled(record)
    await vi.advanceTimersByTimeAsync(0)
    stage.requests[0]!.onTopSum?.(4)
    expect(playback.state).toEqual({ kind: 'animating', record, topSum: 4 })
    stage.requests[0]!.onTopSum?.(9)
    expect(playback.state).toEqual({ kind: 'animating', record, topSum: 9 })

    const next = recordOf(2)
    playback.rolled(next)
    stage.requests[0]!.onTopSum?.(8)
    await vi.advanceTimersByTimeAsync(0)
    expect(playback.state).toEqual({ kind: 'animating', record: next, topSum: null })
  })

  it('再生が終わったら、軌跡を保存庫に移して軌跡キャッシュから消し、見直せる記録にする（09 の6）', async () => {
    const { cache, stage, archive, playback } = setup()
    const payload = payloadOf(1)
    cache.put(refOf(1), payload)
    const record = recordOf(1)
    const reviewable: number[] = []
    playback.subscribe({ reviewable: (ids) => reviewable.push(ids.size) })

    playback.rolled(record)
    await vi.advanceTimersByTimeAsync(0)
    expect(cache.get(refOf(1))).not.toBeNull()
    stage.finish()
    await vi.advanceTimersByTimeAsync(0)

    expect(cache.get(refOf(1))).toBeNull()
    expect(await archive.load(record.rollId)).toBe(payload)
    expect([...playback.reviewableIds]).toEqual([record.rollId])
    expect(reviewable).toEqual([1])
  })

  it('同じ軌跡なら、ホストとゲストで演出に渡る姿勢の列が完全に一致する（09 の I-2, I-3）', async () => {
    const host = setup({ startDelayMs: 20 })
    const guest = setup()
    const payload = payloadOf(1)
    host.cache.put(refOf(1), payload)
    // ゲストは通信で受け取る（同じバイナリの複製）
    guest.cache.put(refOf(1), structuredClone(payload))
    const record = recordOf(1)

    host.playback.rolled(record)
    guest.playback.rolled(record)
    await vi.advanceTimersByTimeAsync(20)

    const [hostRequest] = host.stage.requests
    const [guestRequest] = guest.stage.requests
    expect(hostRequest!.trajectory.positions).toEqual(guestRequest!.trajectory.positions)
    expect(hostRequest!.trajectory.rotations).toEqual(guestRequest!.trajectory.rotations)
    expect(hostRequest!.faces).toEqual(guestRequest!.faces)
  })

  it('ホストは、指定した時間だけ待ってから再生を始める（片道の遅延の見込み。Q-39）', async () => {
    const { cache, stage, playback } = setup({ startDelayMs: 20 })
    cache.put(refOf(1), payloadOf(1))

    playback.rolled(recordOf(1))
    // 待っている間も待機とはみなさない（待機の画面は最後のロールの結果を出すので、演出の前に見えてしまう）
    expect(playback.state.kind).toBe('animating')
    await vi.advanceTimersByTimeAsync(19)
    expect(stage.requests).toHaveLength(0)
    expect(playback.state.kind).toBe('animating')

    await vi.advanceTimersByTimeAsync(1)
    expect(stage.requests).toHaveLength(1)
  })

  describe('軌跡が手元にないとき（保険）', () => {
    it('届くまで待ち、届いたら再生する', async () => {
      const { cache, stage, playback } = setup()
      const record = recordOf(1)

      playback.rolled(record)
      await vi.advanceTimersByTimeAsync(0)
      expect(playback.state).toEqual({ kind: 'receiving', record })

      // 別の軌跡が届いても待ち続ける
      cache.put(refOf(2), payloadOf(2))
      playback.trajectoryArrived(refOf(2))
      await vi.advanceTimersByTimeAsync(0)
      expect(playback.state.kind).toBe('receiving')

      cache.put(refOf(1), payloadOf(1))
      playback.trajectoryArrived(refOf(1))
      await vi.advanceTimersByTimeAsync(0)
      expect(playback.state.kind).toBe('animating')
      expect(stage.requests).toHaveLength(1)
    })

    it('一定時間届かなければ、出目だけを確定表示する', async () => {
      const { stage, playback, archive } = setup()
      const record = recordOf(1)

      playback.rolled(record)
      await vi.advanceTimersByTimeAsync(3000)

      expect(playback.state).toEqual({ kind: 'settled', record, animated: false })
      expect(stage.requests).toHaveLength(0)
      expect(await archive.list()).toEqual([])
      await vi.advanceTimersByTimeAsync(SETTLE_MS)
      expect(playback.state.kind).toBe('idle')
    })
  })

  describe('再生できない軌跡は、出目だけを確定表示する', () => {
    it.each<[string, () => ArrayBuffer]>([
      ['壊れている', () => payloadOf(1).slice(0, 40)],
      ['ダイス数が記録と違う', () => payloadOf(1)],
      ['軌跡 ID がヘッダーと違う', () => payloadOf(2)],
    ])('%s', async (name, payload) => {
      const { cache, stage, playback } = setup()
      cache.put(refOf(1), payload())
      const record = recordOf(1, name === 'ダイス数が記録と違う' ? [1, 2, 3] : [3, 5])

      playback.rolled(record)
      await vi.advanceTimersByTimeAsync(0)

      expect(playback.state).toEqual({ kind: 'settled', record, animated: false })
      expect(stage.requests).toHaveLength(0)
      // 使えない軌跡もキャッシュからは消す
      expect(cache.get(refOf(1))).toBeNull()
    })

    it('演出が失敗しても、出目を確定表示して待機に戻る', async () => {
      const failing: StagePlayer = { play: () => Promise.reject(new Error('WebGL が使えない')) }
      const { cache, playback, diagnostics } = setup({ stage: failing })
      cache.put(refOf(1), payloadOf(1))
      const record = recordOf(1)

      playback.rolled(record)
      await vi.advanceTimersByTimeAsync(0)
      expect(playback.state).toEqual({ kind: 'settled', record, animated: false })
      expect(diagnostics).toEqual([expect.stringContaining('WebGL が使えない')])

      await vi.advanceTimersByTimeAsync(SETTLE_MS)
      expect(playback.state.kind).toBe('idle')
    })
  })

  it('演出の途中で次のロールが届いたら、今の演出を最後まで飛ばして確定し、すぐ次を再生する（04 の3章）', async () => {
    const { cache, stage, playback, states } = setup()
    cache.put(refOf(1), payloadOf(1))
    cache.put(refOf(2), payloadOf(2))
    const first = recordOf(1)
    const second = recordOf(2)

    playback.rolled(first)
    await vi.advanceTimersByTimeAsync(0)
    playback.rolled(second)
    await vi.advanceTimersByTimeAsync(0)

    expect(stage.aborted[0]).toBe(true)
    expect(stage.requests.map((request) => request.trajectory.header.trajectoryId)).toEqual([1, 2])
    expect(playback.state).toEqual({ kind: 'animating', record: second, topSum: null })
    // 1回目の確定表示は、時間を待たずに次へ進む
    expect(states).toEqual(['animating', 'settled', 'animating'])
    expect([...playback.reviewableIds]).toEqual([first.rollId])
  })

  it('確定表示の間に次のロールが届いたら、待たずに次を再生する', async () => {
    const { cache, stage, playback } = setup()
    cache.put(refOf(1), payloadOf(1))
    cache.put(refOf(2), payloadOf(2))

    playback.rolled(recordOf(1))
    await vi.advanceTimersByTimeAsync(0)
    stage.finish()
    await vi.advanceTimersByTimeAsync(100)
    expect(playback.state.kind).toBe('settled')

    playback.rolled(recordOf(2))
    await vi.advanceTimersByTimeAsync(0)
    expect(playback.state.kind).toBe('animating')
  })

  describe('軌跡保存庫', () => {
    it('ゲームの開始・履歴のリセットで空にする。消す前に始めた保存は、見直せる記録に加えない', async () => {
      const { cache, stage, archive, playback } = setup()
      cache.put(refOf(1), payloadOf(1))
      playback.rolled(recordOf(1))
      await vi.advanceTimersByTimeAsync(0)
      stage.finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(playback.reviewableIds.size).toBe(1)

      playback.clearArchive()
      await vi.advanceTimersByTimeAsync(0)

      expect(playback.reviewableIds.size).toBe(0)
      expect(await archive.list()).toEqual([])
    })

    it('保存できなくても、エラーにせず、見直せないだけにする', async () => {
      const archive = new InMemoryTrajectoryArchive()
      archive.save = async () => false
      const { cache, stage, playback, diagnostics } = setup({ archive })
      cache.put(refOf(1), payloadOf(1))

      playback.rolled(recordOf(1))
      await vi.advanceTimersByTimeAsync(0)
      stage.finish()
      await vi.advanceTimersByTimeAsync(0)

      expect(playback.reviewableIds.size).toBe(0)
      expect(diagnostics).toEqual([expect.stringContaining('保存できなかった')])
    })

    it('リロードした後は、保存庫に残っている記録を見直せる記録として読み込む', async () => {
      const archive = new InMemoryTrajectoryArchive()
      const saved = recordOf(1).rollId
      await archive.save(saved, payloadOf(1))
      const { playback } = setup({ archive })

      await playback.restore()

      expect([...playback.reviewableIds]).toEqual([saved])
    })
  })

  describe('見直し（UC-37。09 の6）', () => {
    /** 1回振って再生し終え、保存庫に移して待機に戻ったところ。 */
    async function afterOneRoll() {
      const ctx = setup()
      ctx.cache.put(refOf(1), payloadOf(1))
      const record = recordOf(1, [2, 6])
      ctx.playback.rolled(record)
      await vi.advanceTimersByTimeAsync(0)
      ctx.stage.finish()
      await vi.advanceTimersByTimeAsync(SETTLE_MS)
      await vi.waitFor(() => expect([...ctx.playback.reviewableIds]).toEqual([record.rollId]))
      expect(ctx.playback.state.kind).toBe('idle')

      return { ...ctx, record }
    }

    it('保存した軌跡を、記録の出目で再生する。再生し終えたら、記録の合計を出したまま待つ', async () => {
      const { stage, playback, record } = await afterOneRoll()

      const reviewed = playback.startReview(record)
      await vi.advanceTimersByTimeAsync(0)

      expect(playback.state).toEqual({ kind: 'reviewing', record, topSum: null, finished: false })
      expect(stage.requests).toHaveLength(2)
      expect(stage.requests[1]!.faces).toEqual([2, 6])
      expect(stage.requests[1]!.trajectory.header.trajectoryId).toBe(record.trajectory.trajectoryId)
      stage.requests[1]!.onTopSum?.(5)
      expect(playback.state).toMatchObject({ kind: 'reviewing', topSum: 5 })

      stage.finish()
      expect(await reviewed).toBe(true)
      expect(playback.state).toEqual({ kind: 'reviewing', record, topSum: 8, finished: true })

      playback.endReview()
      expect(playback.state).toEqual({ kind: 'idle' })
    })

    it('見直している途中に本番のロールが届いたら、見直しを打ち切って本番を再生する', async () => {
      const { cache, stage, playback, record } = await afterOneRoll()
      cache.put(refOf(2), payloadOf(2))

      const reviewed = playback.startReview(record)
      await vi.advanceTimersByTimeAsync(0)
      const next = recordOf(2)
      playback.rolled(next)
      await vi.advanceTimersByTimeAsync(0)

      expect(await reviewed).toBe(true)
      expect(stage.aborted[1]).toBe(true)
      expect(playback.state).toEqual({ kind: 'animating', record: next, topSum: null })
    })

    it('別の記録を見直したら、前の見直しを打ち切る', async () => {
      const { stage, playback, record } = await afterOneRoll()

      void playback.startReview(record)
      await vi.advanceTimersByTimeAsync(0)
      void playback.startReview(record)
      await vi.advanceTimersByTimeAsync(0)

      expect(stage.aborted[1]).toBe(true)
      expect(stage.requests).toHaveLength(3)
      expect(playback.state.kind).toBe('reviewing')
    })

    it('本番の再生中や、保存していない記録は見直さない', async () => {
      const { cache, playback, record } = await afterOneRoll()
      cache.put(refOf(2), payloadOf(2))
      playback.rolled(recordOf(2))
      await vi.advanceTimersByTimeAsync(0)

      expect(await playback.startReview(record)).toBe(false)
      expect(playback.state.kind).toBe('animating')

      const { playback: fresh } = setup()
      expect(await fresh.startReview(recordOf(9))).toBe(false)
      expect(fresh.state.kind).toBe('idle')
    })
  })

  it('やめると、演出を最後まで飛ばし、それ以降のロールは再生しない', async () => {
    const { cache, stage, playback } = setup()
    cache.put(refOf(1), payloadOf(1))
    cache.put(refOf(2), payloadOf(2))
    playback.rolled(recordOf(1))
    await vi.advanceTimersByTimeAsync(0)

    playback.dispose()
    playback.rolled(recordOf(2))
    await vi.advanceTimersByTimeAsync(SETTLE_MS)

    expect(stage.aborted[0]).toBe(true)
    expect(stage.requests).toHaveLength(1)
  })
})
