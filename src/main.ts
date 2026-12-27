import { registerSW } from 'virtual:pwa-register'
import { createApp } from 'vue'
import App from './App.vue'
import impactSoundUrl from './adapters/sound/impact.bin?url'
import { CannonWorkerSimulator } from './adapters/physics/CannonWorkerSimulator'
import { createSimulationWorker } from './adapters/physics/createSimulationWorker'
import { browserClipboard } from './adapters/platform/BrowserClipboard'
import { createBrowserFileSaver } from './adapters/platform/BrowserFileSaver'
import { createBrowserShareSheet } from './adapters/platform/BrowserShareSheet'
import { createBrowserQrScanner } from './adapters/platform/BrowserQrScanner'
import { BrowserAppInstaller } from './adapters/platform/BrowserAppInstaller'
import { createBrowserNetworkStatus } from './adapters/platform/BrowserNetworkStatus'
import { BrowserWakeLock } from './adapters/platform/BrowserWakeLock'
import { ServiceWorkerUpdates } from './adapters/platform/ServiceWorkerUpdates'
import { detectSupport } from './adapters/platform/browserSupport'
import { WebAudioSoundPlayer } from './adapters/sound/WebAudioSoundPlayer'
import { HeadlessStagePlayer } from './adapters/stage/HeadlessStagePlayer'
import { LazyStagePlayer } from './adapters/stage/LazyStagePlayer'
import { estimateQuality } from './adapters/stage/renderQuality'
import { IndexedDbTrajectoryArchive } from './adapters/storage/IndexedDbTrajectoryArchive'
import { LocalStoragePreferences } from './adapters/storage/LocalStorageStores'
import { TRAJECTORY_FORMAT_VERSION, trajectoryCodec } from './adapters/trajectory/TrajectoryCodec'
import { AppContext } from './app/AppContext'
import { loadConfig } from './app/config'
import { browserRandomness } from './app/randomness'
import { DeviceId } from './domain/shared/DeviceId'
import { uiServicesKey } from './ui/context'
import { createAppI18n, loadMessages, resolveLocale } from './ui/i18n'

/*
 * 組み立てる場所（07 の composition root）。ブラウザ固有の部品はここで作って渡す。
 */

// 通信（RTCPeerConnection）と IndexedDB があるかを、起動時に確かめる（07 の 4.4）
const support = detectSupport(window)

const config = loadConfig(
  import.meta.env,
  new URL(import.meta.env.BASE_URL, window.location.origin).href,
)
/** 開発中だけ、診断を console.debug に出す（09 の 4）。 */
const diagnostic = import.meta.env.DEV
  ? (message: string) => console.debug(`[p2pdice] ${message}`)
  : undefined

// 表示の言語は、端末設定から先に決める（ソロの既定の名前を、その言語にするため）
const preferences = new LocalStoragePreferences({
  storage: window.localStorage,
  prefix: config.storagePrefix,
  generateDeviceId: () => DeviceId.of(browserRandomness.uuid()),
  diagnostic,
}).load()
const locale = resolveLocale(preferences.locale, navigator.languages)
// 文言は、使う言語の分だけ読む（07 の 4.6）。ほかの言語は、切り替えたときに読む
const i18n = createAppI18n(locale, await loadMessages(locale))
document.documentElement.lang = locale

// 衝突音。ブラウザは利用者が操作するまで音を出させないので、最初の操作で準備する
const sound = new WebAudioSoundPlayer({
  // ダイス同士も、ダイスと床・壁も、同じ素材を使う
  urls: { dieToDie: impactSoundUrl, dieToTray: impactSoundUrl },
  enabled: preferences.soundEnabled,
  diagnostic,
})

// 音の調整パネル（デバッグ用）。無効なら、ビルドにも入らない（この条件はビルドのときに決まる）
const soundLab =
  import.meta.env.VITE_SOUND_LAB === 'true'
    ? (await import('./debug/mountSoundLab')).mountSoundLab({
        player: sound,
        storage: window.localStorage,
        prefix: config.storagePrefix,
      })
    : null

// 描画の品質は、選んでいなければ起動のたびに端末の性能の手がかりから推定する（09 の描画の品質の設定）
const estimatedQuality = estimateQuality(navigator)

// 3D の描画（three.js）は大きいので、キャンバスが画面に出てから読み込む。読み込むまでは軌跡の長さだけ待つ
const stage = new LazyStagePlayer({
  load: async () => {
    const { ThreeStagePlayer } = await import('./adapters/stage/three/ThreeStagePlayer')
    return new ThreeStagePlayer({
      quality: preferences.renderQuality ?? estimatedQuality,
      sound,
      soundOf: soundLab?.soundOf,
    })
  },
  fallback: new HeadlessStagePlayer(),
  diagnostic,
})

const context = new AppContext({
  config,
  storage: window.localStorage,
  randomness: browserRandomness,
  clock: () => Date.now(),
  // Worker はソロ・ホストとして最初に軌跡を作るときに起動する（ゲストでは起動しない）
  simulator: new CannonWorkerSimulator({ createWorker: createSimulationWorker, diagnostic }),
  headers: trajectoryCodec,
  decoder: trajectoryCodec,
  stage,
  // 再生が終わった軌跡は IndexedDB に移し、メモリに溜めない（09 の6）
  archive: new IndexedDbTrajectoryArchive({
    indexedDB: support.indexedDB ? window.indexedDB : undefined,
    name: `${config.storagePrefix}-trajectories`,
    diagnostic,
  }),
  formatVersion: TRAJECTORY_FORMAT_VERSION,
  defaultName: i18n.global.t('defaultName'),
  diagnostic,
  peerJs: import.meta.env.DEV ? { logger: console } : {},
  // ホストかゲストの間だけ、画面のスリープを止める（古い iOS などには API がない）
  // 通信の機能がなければ、ルームを開く・参加するを出さない（ソロは使える）
  canConnect: support.peerConnection,
  wakeLock: new BrowserWakeLock({
    api: 'wakeLock' in navigator ? navigator.wakeLock : undefined,
    document,
    diagnostic,
  }),
})

createApp(App)
  .use(i18n)
  .provide(uiServicesKey, {
    context,
    clipboard: browserClipboard,
    files: createBrowserFileSaver({
      document,
      createObjectURL: (blob) => URL.createObjectURL(blob),
      revokeObjectURL: (url) => URL.revokeObjectURL(url),
    }),
    share: createBrowserShareSheet(navigator),
    // カメラは安全なコンテキスト（HTTPS）でだけ使える。使えなければ、QR を読むボタンを出さない
    qrScanner: createBrowserQrScanner({ mediaDevices: navigator.mediaDevices }),
    // Service Worker を登録する。新しい版は知らせるだけで、利用者が押したら反映する（07 の 4.5）
    updates: new ServiceWorkerUpdates({
      register: registerSW,
      reload: () => window.location.reload(),
      session: sessionStorageOrNull(),
      prefix: config.storagePrefix,
      diagnostic,
    }),
    network: createBrowserNetworkStatus(window),
    installer: new BrowserAppInstaller(window),
    stage,
    sound,
    estimatedQuality,
  })
  .mount('#app')

if (import.meta.env.DEV) {
  // 開発中だけ出る Vue DevTools のボタンが、下のタブに重なって押せなくなるので、左の端に移す
  const style = document.createElement('style')
  style.textContent =
    '#__vue-devtools-container__ .vue-devtools__anchor { top: 50% !important; left: 24px !important; }'
  document.head.append(style)
}

/** `sessionStorage`。保存を禁じた設定などで使えなければ `null`。 */
function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
