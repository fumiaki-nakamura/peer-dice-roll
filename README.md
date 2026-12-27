# peer-dice-roll

This template should help get you started developing with Vue 3 in Vite.

## Recommended IDE Setup

[VS Code](https://code.visualstudio.com/) + [Vue (Official)](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (and disable Vetur).

## Recommended Browser Setup

- Chromium-based browsers (Chrome, Edge, Brave, etc.):
  - [Vue.js devtools](https://chromewebstore.google.com/detail/vuejs-devtools/nhdogjmejiglipccpnnnanhbledajbpd)
  - [Turn on Custom Object Formatter in Chrome DevTools](http://bit.ly/object-formatters)
- Firefox:
  - [Vue.js devtools](https://addons.mozilla.org/en-US/firefox/addon/vue-js-devtools/)
  - [Turn on Custom Object Formatter in Firefox DevTools](https://fxdx.dev/firefox-devtools-custom-object-formatters/)

## Type Support for `.vue` Imports in TS

TypeScript cannot handle type information for `.vue` imports by default, so we replace the `tsc` CLI with `vue-tsc` for type checking. In editors, we need [Volar](https://marketplace.visualstudio.com/items?itemName=Vue.volar) to make the TypeScript language service aware of `.vue` types.

## Customize configuration

See [Vite Configuration Reference](https://vite.dev/config/).

## Project Setup

Node.js は 24 を使う（`.node-version`。使える範囲は `package.json` の `engines`）。

```sh
npm install
```

ふだん使う Node.js が別の版なら、[nodebrew](https://github.com/hokaccha/nodebrew) で、既定を変えずにこのプロジェクトだけ 24 で動かせる
（`<version>` は `nodebrew ls-remote` で出る v24 の版）。

```sh
nodebrew install <version>                  # 足すだけで、既定の版は変わらない
nodebrew exec <version> -- npm install
nodebrew exec <version> -- npm run dev
```

通信ライブラリ peer-ts-promise は、別のリポジトリで作ったビルド成果物を `vendor/peer-ts-promise/` に置いて読み込む
（`file:./vendor/peer-ts-promise`）。ほかのリポジトリを用意しなくても、`npm install` だけで動く。
ライブラリを新しくするときの手順と、どのコミットから作ったかは `vendor/peer-ts-promise/VENDORED.md` に書いてある。

### Compile and Hot-Reload for Development

```sh
npm run dev
```

開発サーバは LAN に出す。カメラ（QR の読み取り）・クリップボード・画面のスリープ抑止は HTTPS でしか動かないので、
[mkcert](https://github.com/FiloSottile/mkcert) があれば、LAN の IP アドレスの証明書を作って HTTPS で起動する（docs/domain/07 の 4.4）。
証明書は `node_modules/.tmp/dev-https/` に IP アドレスごとに作る。mkcert がなければ HTTP で起動する。

```sh
brew install mkcert
mkcert -install   # このマシンのブラウザに、mkcert のルート証明書を信頼させる
```

スマホで確かめるときは、スマホにも mkcert のルート証明書（`mkcert -CAROOT` のフォルダの `rootCA.pem`）を入れて信頼させてから、
開発サーバが表示する Network の URL（`https://<LAN の IP アドレス>:5173/`）を開く。

- iOS: `rootCA.pem` を AirDrop などで送ってプロファイルとしてインストールし、「設定 > 一般 > 情報 > 証明書信頼設定」でフル信頼をオンにする
- Android: 「設定 > セキュリティ > 暗号化と認証情報 > 証明書のインストール > CA 証明書」から入れる（機種によって場所が違う）

### 音の調整パネル（デバッグ用）

```sh
VITE_SOUND_LAB=true npm run dev -- --host 127.0.0.1
```

振りながら、鳴らし方の式（音量と高さの幅など）を変えられる。設定はブラウザに保存する。
「変えた値をコピー」で出る JSON を、`src/adapters/sound/` の `COLLISION_SOUND_TUNING` に反映する。

### 効果音の差し替え

```sh
node scripts/packSound.ts <音声ファイル>
```

素材だけを取り出されにくいように、詰めた形（`src/adapters/sound/impact.bin`）で置く。元の音声ファイルはリポジトリに入れない。

### Type-Check, Compile and Minify for Production

ビルドには `VITE_STORAGE_PREFIX`（保存のキーの接頭辞）が必須（docs/domain/07 の 4.2）。
環境変数は `.env.local` などに書くか、コマンドの前に付ける。

| 変数 | 内容 | 例 |
|---|---|---|
| `VITE_STORAGE_PREFIX` | 保存のキーの接頭辞（必須。公開するときは `peer-dice-roll`。公開した後は変えない。開発サーバでは省くと `p2pdice-dev`） | `peer-dice-roll` |
| `VITE_BASE_PATH` | 配信のサブパス | `/peer-dice-roll/` |
| `VITE_PUBLIC_URL` | 招待リンクの元になる公開 URL（省くと今のページの URL） | `https://<アカウント>.github.io/peer-dice-roll/` |
| `VITE_TRAJECTORY_POOL_SIZE` | 軌跡プールの容量（最小2） | `3` |
| `VITE_ROLL_START_DELAY_MS` | ホストの再生の開始を遅らせる時間（ミリ秒） | `20` |
| `VITE_SOUND_LAB` | `true` なら、音の調整パネル（デバッグ用）を出す。既定は出さない | `true` |

```sh
VITE_STORAGE_PREFIX=peer-dice-roll npm run build
```

### 公開（GitHub Pages）

> リポジトリの変数 `PAGES_DEPLOY_ENABLED` が `true` でない間は、検査とビルドだけをして公開はしない。

`main` に push すると、GitHub Actions（`.github/workflows/deploy-pages.yml`）がリント・テスト・型検査を通してからビルドし、
GitHub Pages に公開する（docs/domain/07 の 4.1）。Actions の画面から手で動かすこともできる。プルリクエストでは検査とビルドだけをする。

- 初回だけ、リポジトリの Settings > Pages で、Source を「GitHub Actions」にしておく
- 公開を始めるときは、Settings > Secrets and variables > Actions > Variables に `PAGES_DEPLOY_ENABLED` を `true` で足す
- `VITE_BASE_PATH`・`VITE_PUBLIC_URL` は Pages の設定から組み立てる（`https://<アカウント>.github.io/<リポジトリ名>/`）。接頭辞は `peer-dice-roll` で固定

### Run Unit Tests with [Vitest](https://vitest.dev/)

テストは `src/**/__tests__/*.spec.ts` に置く（開発用のスクリプトのテストは `scripts/**/__tests__/*.spec.ts`）。

```sh
npm test             # 1回だけ実行
npm run test:watch   # 変更を監視して実行
```

### Lint with [ESLint](https://eslint.org/)

```sh
npm run lint
```
