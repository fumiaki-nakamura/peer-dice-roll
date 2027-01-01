# P2Pダイス

ブラウザだけで、離れた人とも同じダイスを振れるアプリです。アカウント登録もインストールも要りません。
ルームを開いた人（ホスト）の端末と参加者の端末が直接つながり、全員の画面で同じダイスが同じように転がります。

**遊ぶ: <https://fumiaki-nakamura.github.io/peer-dice-roll/>**

_A peer-to-peer dice rolling app for the browser. Everyone in the room sees the same 3D dice roll the same way. The UI is available in Japanese and English; the documentation is in Japanese._

## できること

- 1〜10個のダイスを 3D で振る。1人でも、最大10台・10人のルームでも遊べる
- 招待リンクか QR コードで参加する。1台の端末を何人かで回して使うこともできる
- 出目の決め方を「ランダム」「バッグ」（偏りが小さい）「ランダム＋バッグ」から選ぶ
- 手番の管理（順番制・フリー）、振り直し、手番順の並び替え
- 履歴と、期待値つきの出目の統計。過去のロールをもう一度再生する。コピーと CSV の保存
- ホーム画面に追加でき（PWA）、1人で振るだけならオフラインでも動く

## 使う前に知っておいてほしいこと

- 端末どうしをつなぐきっかけに、[PeerJS](https://peerjs.com/) の公開サーバを使います。回線によっては、つながらないことがあります
- 端末どうしが直接通信する仕組み（WebRTC）のため、同じルームの相手の端末には、自分の IP アドレスが伝わります。招待リンクは、知っている人にだけ渡してください
- 名前・履歴・設定は、それぞれの端末のブラウザに保存します。このアプリのためのサーバはありません

## 開発

Vue 3・TypeScript・Vite で作っています。3D の描画は three.js、物理演算は cannon-es、通信は PeerJS です。

Node.js は 24 を使う（`.node-version`。使える範囲は `package.json` の `engines`）。

```sh
npm install
npm run dev
```

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバを起動する |
| `npm test` | テストを1回だけ実行する（`npm run test:watch` は変更を監視する） |
| `npm run type-check` | 型検査 |
| `npm run lint` | リント（直せるものは書き換える） |
| `npm run format` | `src/` の整形 |
| `npm run build` | 型検査と本番のビルド（下の環境変数が必須） |

テストは `src/**/__tests__/*.spec.ts` に置く（開発用のスクリプトのテストは `scripts/**/__tests__/*.spec.ts`）。

設計の資料は [docs/](./docs/README.md) にある。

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

### スマホでの確認と HTTPS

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

### 本番のビルド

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

リポジトリが public なら、`main` に push するたびに、GitHub Actions（`.github/workflows/deploy-pages.yml`）が
リント・テスト・型検査を通してからビルドし、GitHub Pages に公開する（docs/domain/07 の 4.1）。
private の間とプルリクエストでは、検査とビルドだけをして公開はしない。private から public に変えたときにも動く。

- 初回だけ、リポジトリの Settings > Pages で、Source を「GitHub Actions」にする。その前に動いて失敗した分は、Actions の画面から動かし直す
- `VITE_BASE_PATH`・`VITE_PUBLIC_URL` は Pages の設定から組み立てる（`https://<アカウント>.github.io/<リポジトリ名>/`）。接頭辞は `peer-dice-roll` で固定

## ライセンス

ソースコードと資料は [MIT License](./LICENSE) です。次の素材は対象外で、それぞれの条件に従います。

| 素材 | 条件 |
|---|---|
| アイコン（`public/favicon.ico`、`public/icons/`） | [Rolling dices](https://game-icons.net/1x1/delapouite/rolling-dices.html)（Delapouite、game-icons.net）を加工したもの。[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| 効果音（`src/adapters/sound/impact.bin`） | フリー素材を加工したもの。このアプリの効果音として使うためだけに置いている。**取り出しての利用や再配布はできない** |

使っているライブラリのライセンスは、アプリの「クレジット」で読めます。
