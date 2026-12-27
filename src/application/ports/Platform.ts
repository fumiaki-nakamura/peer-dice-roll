/*
 * ブラウザ固有の機能のポート（07 の 4.8 の M-1）。アプリ化（.NET MAUI）のときに、アプリ側の実装に差し替える。
 */

/** 端末で使える機能（07 の 4.4。起動時に確かめる）。 */
export type PlatformSupport = {
  /** 端末間の通信（WebRTC の `RTCPeerConnection`）。なければルームを開けず、参加もできない（ソロは使える）。 */
  readonly peerConnection: boolean
  /** IndexedDB。なければ、再生済みの軌跡を保存できない（見直せないだけ）。 */
  readonly indexedDB: boolean
}

/**
 * 画面のスリープを止める（04 の 1、Q-29）。ホストかゲストの間だけ止め、ソロでは止めない。
 * 止められない環境（対応していない・電池が少ないなど）では、何もしない。
 */
export interface WakeLock {
  /** 止めたい（`true`）か、止めなくてよいか。止めたい間は、タブに戻ったときにかけ直す（ブラウザが解くため）。 */
  setActive(active: boolean): void
}

/** アプリの新しい版（PWA の更新。07 の 4.5）。新しい版は、利用者が押したときだけ反映する。 */
export interface AppUpdates {
  /** 新しい版が反映を待っているか。 */
  readonly available: boolean
  /** 新しい版を見つけたら知らせる。戻り値を呼ぶとやめる。 */
  subscribe(listener: () => void): () => void
  /** 新しい版に切り替えて、再読み込みする。 */
  apply(): Promise<void>
  /**
   * 新しい版を確かめ、あれば切り替えて、なければそのまま読み込み直す（版の食い違いで参加を断られたとき）。
   * 少し前に読み込み直したばかりなら、繰り返さないよう何もせず `false` を返す。
   */
  refresh(): Promise<boolean>
}

/**
 * ホーム画面への追加の案内のしかた（PWA のインストール。07 の 4.5）。
 * - `prompt`: ブラウザのインストールの画面を出せる（Android の Chrome など）
 * - `ios`: その仕組みがないので、「共有 → ホーム画面に追加」の手順を案内する
 * - `none`: 案内しない（インストール済み・ホーム画面から開いている・対応していない）
 */
export type InstallGuide = 'prompt' | 'ios' | 'none'

/** ホーム画面への追加（PWA のインストール。07 の 4.5）。 */
export interface AppInstaller {
  readonly guide: InstallGuide
  /** 案内のしかたが変わったら知らせる。戻り値を呼ぶとやめる。 */
  subscribe(listener: () => void): () => void
  /** ブラウザのインストールの画面を出す（`guide` が `prompt` のとき）。インストールしたら `true`。 */
  prompt(): Promise<boolean>
}

/** 端末がネットにつながっているか（ルームの作成と参加にはシグナリングが要る。07 の 4.5）。 */
export interface NetworkStatus {
  readonly online: boolean
  /** つながり方が変わったら知らせる。戻り値を呼ぶとやめる。 */
  subscribe(listener: () => void): () => void
}

/** カメラで QR コードを読む（招待の読み取り。UC-05）。 */
export interface QrScanner {
  /** カメラを使える環境か（使えなければ、読み取りのボタンを出さない）。 */
  readonly available: boolean
  /**
   * `video` にカメラの映像を映して読み取る。`accept` が `true` を返した文字列で解決する（ほかの QR は無視して読み続ける）。
   * `signal` でやめたら `null` で解決する。カメラを使えなければ（許可されない・カメラがない）投げる。
   */
  scan(
    video: HTMLVideoElement,
    options: { readonly accept: (text: string) => boolean; readonly signal: AbortSignal },
  ): Promise<string | null>
}

/** 共有した結果。取り消しはエラーにしない。 */
export type ShareResult = 'shared' | 'cancelled' | 'failed'

/** 端末の共有の画面（Web Share）で、リンクを渡す（招待。UC-04）。 */
export interface ShareSheet {
  /** 共有の画面を出せる環境か（出せなければ、共有のボタンを出さない）。 */
  readonly available: boolean
  share(content: { readonly title: string; readonly url: string }): Promise<ShareResult>
}

/** 端末にファイルを保存する（履歴の CSV の書き出し。UC-40）。端末の中に保存するだけで、外には送らない。 */
export interface FileSaver {
  /** 保存の操作を始められたら `true`（保存先の選択やプレビューは端末に任せる）。 */
  save(file: {
    readonly name: string
    readonly type: string
    readonly content: string
  }): Promise<boolean>
}

/** クリップボードに文字を書く（招待リンク・履歴のコピー）。 */
export interface ClipboardWriter {
  /** 書けたら `true`。HTTPS でない・許可がないなどで書けなければ `false`（手でコピーしてもらう）。 */
  writeText(text: string): Promise<boolean>
}
