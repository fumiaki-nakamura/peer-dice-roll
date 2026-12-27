import { createI18n } from 'vue-i18n'
import type { Locale } from '../../application/ports/Storage'
import type { Messages } from './ja'

/**
 * 表示の言語を決める（07 の 4.6）。利用者が選んだ言語があればそれ、なければブラウザの言語が日本語なら日本語、
 * それ以外は英語。
 */
export function resolveLocale(chosen: Locale | null, browserLanguages: readonly string[]): Locale {
  if (chosen !== null) {
    return chosen
  }

  return browserLanguages.some((language) => language.toLowerCase().startsWith('ja')) ? 'ja' : 'en'
}

/**
 * 言語ごとの文言の読み込み。文言は言語ごとに別のチャンクにし、使う言語だけを読む（07 の 4.6。初回の読み込みを小さくする）。
 * ここ以外から ja.ts・en.ts を（型以外で）読み込むと、チャンクが分かれなくなる。
 */
const loaders: Record<Locale, () => Promise<Messages>> = {
  ja: async () => (await import('./ja')).ja,
  en: async () => (await import('./en')).en,
}

/** その言語の文言を読み込む。 */
export function loadMessages(locale: Locale): Promise<Messages> {
  return loaders[locale]()
}

/**
 * vue-i18n の設定。最初は、起動時に決めた言語の文言だけを持つ。
 * キーの過不足は型で確かめているので、ほかの言語に頼らない（読み込んでいない言語に頼れないため）。
 */
export function createAppI18n(locale: Locale, messages: Messages) {
  return createI18n<[Messages], Locale, false>({
    legacy: false,
    locale,
    fallbackLocale: false,
    messages: { [locale]: messages } as Record<Locale, Messages>,
  })
}

/** 文言を足すのに使う、vue-i18n の部分。 */
type MessageRegistry = {
  readonly availableLocales: readonly string[]
  setLocaleMessage(locale: Locale, messages: Messages): void
}

/** その言語の文言を、まだ読み込んでいなければ読み込んで足す（言語を切り替える前に呼ぶ。UC-42）。 */
export async function ensureMessages(
  i18n: MessageRegistry,
  locale: Locale,
  load: (locale: Locale) => Promise<Messages> = loadMessages,
): Promise<void> {
  if (!i18n.availableLocales.includes(locale)) {
    i18n.setLocaleMessage(locale, await load(locale))
  }
}
