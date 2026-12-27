/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** 環境変数（docs/domain/07 の 4.3）。ビルドのときに埋め込まれる。 */
interface ImportMetaEnv {
  /** 保存のキーの接頭辞（ビルドでは必須）。 */
  readonly VITE_STORAGE_PREFIX?: string
  /** 配信のサブパス（例: `/peer-dice-roll/`）。 */
  readonly VITE_BASE_PATH?: string
  /** 招待リンクの元になる公開 URL。 */
  readonly VITE_PUBLIC_URL?: string
  /** 軌跡プールの容量（最小2、既定3）。 */
  readonly VITE_TRAJECTORY_POOL_SIZE?: string
  /** ホストが自分の再生の開始を遅らせる時間（ミリ秒、既定 20）。 */
  readonly VITE_ROLL_START_DELAY_MS?: string
  /** `true` なら、音の調整パネル（デバッグ用）を出す。既定は出さない。 */
  readonly VITE_SOUND_LAB?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** 使っているライブラリの一覧（scripts/thirdPartyLicenses.ts がビルドで作る。UC-24）。 */
declare module 'virtual:third-party-licenses' {
  const licenses: readonly {
    readonly name: string
    readonly version: string
    readonly license: string
    readonly homepage: string | null
    /** アプリが直接使っているか。 */
    readonly direct: boolean
  }[]
  export default licenses
}
