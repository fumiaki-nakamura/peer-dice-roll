/** vue-i18n の、ここで使う部分。 */
type Translate = {
  t(key: string, named?: Record<string, unknown>): string
  te(key: string): boolean
}

/** 拒否理由などのコードを、表示の言語の文言にする。 */
export function errorMessage(i18n: Translate, code: string): string {
  if (code === 'connectFailed') {
    return i18n.t('error.connectFailed')
  }
  const key = `error.reject.${code}`

  return i18n.te(key) ? i18n.t(key) : i18n.t('error.unknown', { code })
}
