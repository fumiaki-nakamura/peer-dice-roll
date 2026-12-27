import type { FakeNetwork } from '../../adapters/peerjs/__tests__/fakePeerJs'
import { PlaceholderSimulator } from '../../adapters/physics/PlaceholderSimulator'
import { HeadlessStagePlayer } from '../../adapters/stage/HeadlessStagePlayer'
import { MemoryStorage } from '../../adapters/storage/__tests__/MemoryStorage'
import { InMemoryTrajectoryArchive } from '../../adapters/trajectory/InMemoryTrajectoryArchive'
import {
  PLACEHOLDER_FORMAT_VERSION,
  placeholderDecoder,
  placeholderHeaders,
} from '../../adapters/trajectory/PlaceholderTrajectory'
import type { WakeLock } from '../../application/ports/Platform'
import type { StagePlayer } from '../../application/ports/Stage'
import type { PhysicsSimulator, TrajectoryArchive } from '../../application/ports/Trajectory'
import { AppContext } from '../AppContext'
import type { AppConfig } from '../config'
import type { Randomness } from '../randomness'

/*
 * テスト用の端末（AppContext）。偽の PeerJS とメモリ上の保存で、何台でも同じプロセスで動かせる。
 */

export const config: AppConfig = {
  storagePrefix: 'p2pdice-test',
  publicUrl: 'https://example.github.io/peer-dice-roll/',
  trajectoryPoolSize: 3,
  rollStartDelayMs: 0,
}

/** 招待のない、アプリのページの URL。 */
export const PAGE = 'https://example.github.io/peer-dice-roll/'

/** 端末ごとに違う値を返す、決まった乱数。 */
export function testRandomness(device: number): Randomness {
  let n = 0

  return {
    uuid: () =>
      `${device.toString(16).padStart(8, '0')}-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`,
    uint32: () => device * 1000 + ++n,
    token: () => `token-${device}`,
  }
}

const created: AppContext[] = []

/** 作った端末のホストの部品（ハートビートのタイマーなど）を止める。テストの後に呼ぶ。 */
export function disposeDevices(): void {
  for (const context of created.splice(0)) {
    const { mode } = context
    if (mode.kind !== 'guest') {
      mode.session.dispose()
    }
  }
}

/** 1台の端末。名前を入れてあれば、保存しておく。 */
export function createDevice(
  network: FakeNetwork,
  options: {
    id: number
    name?: string
    storage?: MemoryStorage
    simulator?: PhysicsSimulator
    archive?: TrajectoryArchive
    stage?: StagePlayer
    wakeLock?: WakeLock
    canConnect?: boolean
    /** 通信の版（版の食い違いを試すときだけ）。 */
    protocolVersion?: string
    /** ping の間隔（接続の品質を試すときだけ。既定は止める）。 */
    pingInterval?: number
  },
): { context: AppContext; storage: MemoryStorage } {
  const storage = options.storage ?? new MemoryStorage()
  const context = new AppContext({
    config,
    storage,
    randomness: testRandomness(options.id),
    clock: () => Date.now(),
    simulator:
      options.simulator ??
      new PlaceholderSimulator({
        formatVersion: PLACEHOLDER_FORMAT_VERSION,
        durationMs: 10,
      }),
    headers: placeholderHeaders,
    decoder: placeholderDecoder,
    stage: options.stage ?? new HeadlessStagePlayer(),
    archive: options.archive ?? new InMemoryTrajectoryArchive(),
    formatVersion: PLACEHOLDER_FORMAT_VERSION,
    defaultName: 'プレイヤー',
    peerJs: {
      createPeer: network.createPeer,
      ping: options.pingInterval === undefined ? false : { interval: options.pingInterval },
      reconnect: { delays: [10] },
      protocolVersion: options.protocolVersion,
    },
    wakeLock: options.wakeLock,
    canConnect: options.canConnect,
  })
  if (options.name !== undefined) {
    context.preferences.save({ ...context.preferences.load(), playerName: options.name })
  }
  created.push(context)

  return { context, storage }
}

export function hostSessionOf(context: AppContext) {
  const { mode } = context
  if (mode.kind === 'guest') {
    throw new Error('ホストかソロのはず')
  }

  return mode.session
}

export function guestSessionOf(context: AppContext) {
  const { mode } = context
  if (mode.kind !== 'guest') {
    throw new Error('ゲストのはず')
  }

  return mode.session
}
