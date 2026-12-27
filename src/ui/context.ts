import { type InjectionKey, inject } from 'vue'
import type { AppContext } from '../app/AppContext'
import type {
  AppInstaller,
  AppUpdates,
  ClipboardWriter,
  FileSaver,
  NetworkStatus,
  QrScanner,
  ShareSheet,
} from '../application/ports/Platform'
import type { StageSound, StageSurface } from '../application/ports/Stage'
import type { RenderQuality } from '../application/ports/Storage'

/** 画面が使う、アプリの部品。`main.ts` で組み立てて渡す。 */
export type UiServices = {
  readonly context: AppContext
  readonly clipboard: ClipboardWriter
  /** 端末にファイルを保存する（履歴の CSV）。 */
  readonly files: FileSaver
  /** 端末の共有の画面（招待リンクを渡す）。 */
  readonly share: ShareSheet
  /** カメラで招待の QR コードを読む。 */
  readonly qrScanner: QrScanner
  /** アプリの新しい版（PWA の更新）。 */
  readonly updates: AppUpdates
  /** ネットにつながっているか（オフラインの間は、ルームの作成と参加を押せない）。 */
  readonly network: NetworkStatus
  /** ホーム画面への追加の案内。 */
  readonly installer: AppInstaller
  /** 演出を描く場所（3D のキャンバスをつなぐ）。 */
  readonly stage: StageSurface
  /** 効果音の ON/OFF。 */
  readonly sound: StageSound
  /** 描画の品質を選んでいないときに使う品質（端末の性能の手がかりから起動時に推定したもの）。 */
  readonly estimatedQuality: RenderQuality
}

export const uiServicesKey: InjectionKey<UiServices> = Symbol('uiServices')

export function useUiServices(): UiServices {
  const services = inject(uiServicesKey)
  if (services === undefined) {
    throw new Error('アプリの部品が渡されていない（main.ts で provide する）')
  }

  return services
}
