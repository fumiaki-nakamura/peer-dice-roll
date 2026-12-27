/** アプリの設定（07 の 4.3 の環境変数）。ビルドのときに埋め込まれる。 */
export type AppConfig = {
  /** 保存のキーの接頭辞（`VITE_STORAGE_PREFIX`）。ホストの Peer ID の先頭にも使う。 */
  readonly storagePrefix: string
  /** 招待リンクの元になる公開 URL（`VITE_PUBLIC_URL`）。 */
  readonly publicUrl: string
  /** 軌跡プールの容量（`VITE_TRAJECTORY_POOL_SIZE`。最小2、既定3）。 */
  readonly trajectoryPoolSize: number
  /** ホストが自分の再生の開始を遅らせる時間（`VITE_ROLL_START_DELAY_MS`。既定 20）。 */
  readonly rollStartDelayMs: number
}

/** 開発サーバ（`npm run dev`）で接頭辞を指定しなかったときの値。ビルドでは使わない。 */
const DEV_STORAGE_PREFIX = 'p2pdice-dev'

/** 接頭辞に使える文字（ホストの Peer ID にも入るので、PeerJS の ID に使える文字に限る）。 */
const PREFIX_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

/**
 * 環境変数から設定を読む。不正な値なら投げる（起動を止めて気づけるようにする）。
 *
 * @param env `import.meta.env`
 * @param fallbackPublicUrl `VITE_PUBLIC_URL` がないときの公開 URL（開発中の、今のページの URL）
 */
export function loadConfig(
  env: Readonly<Record<string, unknown>>,
  fallbackPublicUrl: string,
): AppConfig {
  const prefix =
    stringOf(env['VITE_STORAGE_PREFIX']) ?? (env['DEV'] === true ? DEV_STORAGE_PREFIX : null)
  if (prefix === null || !PREFIX_PATTERN.test(prefix)) {
    throw new Error(
      `VITE_STORAGE_PREFIX は英数字・ハイフン・下線の1〜32文字にする: ${String(prefix)}`,
    )
  }

  const publicUrl = stringOf(env['VITE_PUBLIC_URL']) ?? fallbackPublicUrl
  try {
    new URL(publicUrl)
  } catch {
    throw new Error(`VITE_PUBLIC_URL が URL ではない: ${publicUrl}`)
  }

  return {
    storagePrefix: prefix,
    publicUrl,
    trajectoryPoolSize: integerOf(env, 'VITE_TRAJECTORY_POOL_SIZE', 3, 2),
    rollStartDelayMs: integerOf(env, 'VITE_ROLL_START_DELAY_MS', 20, 0),
  }
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function integerOf(
  env: Readonly<Record<string, unknown>>,
  name: string,
  fallback: number,
  min: number,
): number {
  const raw = stringOf(env[name])
  if (raw === null) {
    return fallback
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${name} は ${min} 以上の整数にする: ${raw}`)
  }

  return value
}
