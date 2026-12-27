import { fileURLToPath, URL } from 'node:url'

import { type Plugin, defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import vueDevTools from 'vite-plugin-vue-devtools'
import { devServerOptions } from './scripts/devHttps.ts'
import { thirdPartyLicenses } from './scripts/thirdPartyLicenses.ts'

/**
 * メインのバンドルに入れてはいけないパッケージが入っていたら、ビルドを失敗にする。
 * Worker のバンドルは別のビルドで作られ、このプラグインは通らない。
 *
 * - `anywhere`: メインのビルドのどのチャンクにも入れない。物理エンジン（cannon-es）は Worker にだけ入れる（docs/domain/09 の I-1）
 * - `initial`: 最初に読み込むチャンク（入口と、そこから静的に読み込むもの）に入れない。動的 import の先ならよい
 *   （three.js は大きいので、最初の表示を遅らせないよう後から読み込む。QR のライブラリは、招待を出す・読むときだけ要る）
 */
function forbidInMainBundle(rules: {
  anywhere: readonly string[]
  initial: readonly string[]
}): Plugin {
  const includes = (moduleIds: readonly string[], name: string) =>
    moduleIds.some((id) => id.includes(`/node_modules/${name}/`))

  return {
    name: 'p2pdice:forbid-in-main-bundle',
    apply: 'build',
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((output) => output.type === 'chunk')
      const initial = new Set<string>()
      const visit = (fileName: string) => {
        if (initial.has(fileName)) {
          return
        }
        initial.add(fileName)
        const chunk = chunks.find((candidate) => candidate.fileName === fileName)
        chunk?.imports.forEach(visit)
      }
      chunks.filter((chunk) => chunk.isEntry).forEach((chunk) => visit(chunk.fileName))

      for (const chunk of chunks) {
        const leaked = [
          ...rules.anywhere,
          ...(initial.has(chunk.fileName) ? rules.initial : []),
        ].filter((name) => includes(chunk.moduleIds, name))
        if (leaked.length > 0) {
          this.error(
            `${leaked.join(', ')} がメインのバンドル（${chunk.fileName}）に入っている（docs/domain/09 の I-1。three.js と QR のライブラリは動的 import で読み込む）`,
          )
        }
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command, mode, isPreview }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  // 開発サーバのときだけ、LAN に HTTPS で出す（スマホで確かめるため。07 の 4.4）。テスト（vitest）とプレビューでは作らない
  const devServer =
    command === 'serve' && mode !== 'test' && isPreview !== true
      ? devServerOptions({ certDir: 'node_modules/.tmp/dev-https' })
      : {}

  // 接頭辞なしで保存してしまうのを防ぐため、ビルドでは必須にする（07 の 4.2）
  if (command === 'build' && (env.VITE_STORAGE_PREFIX ?? '').trim() === '') {
    throw new Error('VITE_STORAGE_PREFIX を指定してからビルドする（docs/domain/07 の 4.2）')
  }

  return {
    // GitHub Pages のプロジェクトサイトはサブパスで配信される（07 の 4.1）
    base: env.VITE_BASE_PATH || '/',
    plugins: [
      vue(),
      vueDevTools(),
      forbidInMainBundle({ anywhere: ['cannon-es'], initial: ['three', 'qrcode', 'qr-scanner'] }),
      // 使っているライブラリのライセンス（UC-24 のクレジット）
      thirdPartyLicenses(fileURLToPath(new URL('.', import.meta.url))),
      // PWA（07 の 4.5）。スコープは配信のサブパス（既定）で、ほかのページの Service Worker とぶつけない
      VitePWA({
        // 新しい版は利用者が押したときだけ反映する（ゲーム中に勝手に再読み込みしない）
        registerType: 'prompt',
        // 登録は main.ts で行う（更新の知らせを画面に渡すため）
        injectRegister: false,
        // マニフェストのアイコンとマニフェストは自動で事前キャッシュに入る。iOS のホーム画面のアイコンだけ足す
        includeAssets: ['icons/apple-touch-icon.png'],
        manifest: {
          // マニフェストは1つの言語しか持てないので、言語に依存しない名前にする（4.6）
          name: 'P2P Dice',
          short_name: 'P2P Dice',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#000000',
          theme_color: '#000000',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: 'icons/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // キャッシュ名に保存の接頭辞を付ける（同じオリジンのほかのページとぶつけない。4.2）
          cacheId: env.VITE_STORAGE_PREFIX || 'p2pdice-dev',
          // アプリ本体（3D・物理演算の Worker・QR の読み取り・効果音を含む）を事前キャッシュし、ソロはオフラインで動く
          globPatterns: ['**/*.{js,css,html,ico,bin,txt}'],
        },
      }),
    ],
    // Worker は `type: 'module'` で起動する（createSimulationWorker）ので、ES モジュールで出力する
    worker: { format: 'es' },
    build: {
      // three.js のチャンク（約550KB）は、画面が出た後に動的 import で読み込むので、最初の表示は遅らせない
      chunkSizeWarningLimit: 600,
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: devServer,
  }
})
