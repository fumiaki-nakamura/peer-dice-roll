# 07. 同期方式・メッセージ定義・アーキテクチャ

## 1. 同期方式

**ホスト権威＋イベント配信＋バージョン付きスナップショット**にする。
これに加えて、演出の軌跡を送るための**データ転送**（ホスト → ゲストのバイナリ送信）の経路を持つ。

| 項目 | 方式 |
|---|---|
| 状態の持ち主 | ホストだけ（ゲストは複製） |
| ゲスト → ホスト | **コマンド**（要求）。ホストが判定して、受け付けるか拒否する |
| ホスト → ゲスト | 確定した変更を**イベント**（差分）として全員に配る。各イベントには `version` と、反映後の**ハッシュ**（ゲーム進行状況と履歴）を付ける |
| ホスト → ゲスト（データ転送） | **軌跡**（`TrajectoryOffer`）をバイナリで送り、ゲストは受信確認（`TrajectoryAck`）を返す。ルームの状態は変えないので `version` は上げない |
| 参加時 | **スナップショット**（その時点の状態全体）を送る |
| 再接続時 | 手元の履歴がホストと一致していれば、**差分**（足りない分）だけを送る。一致しなければスナップショット |
| 取りこぼしの検出 | ゲストは届いた `version` が「手元 + 1」でなければ、足りないイベントを要求する（差分で回復） |
| 食い違いの検出 | ゲストはイベントを反映した後、自分で計算したハッシュとイベントのハッシュを比べる。違えば**全量の再読込**を要求する（異常系だけ） |
| ソロ | 同じ仕組みを、端末内で送受信する実装に差し替えて使う |

普段は差分（イベント）だけをやりとりし、全量の再読込（スナップショット）は参加時と異常系に限る。詳細は 1.1。

ゲストは自分の操作を先に画面へ反映しない（楽観的更新をしない）。
ロール以外は頻度が低く、ホストの応答を待っても体感上問題ないと考える。ロールも、軌跡を事前に配っておくので、`DiceRolled` を受け取ればすぐに再生が始まる。

### 1.1 ハッシュによる食い違いの検出と回復

イベントの当てはめ方の不具合や、取りこぼしの見逃しで、ゲストの複製がホストと気づかないうちにずれることを防ぐ。

| ハッシュ | 対象 | 計算方法 |
|---|---|---|
| ゲーム進行状況のハッシュ（`stateHash`） | ルームの状態（端末・在室状態・プレイヤー・手番順・ゲームの段階・手番・設定・`version`） | 正規化した表現（項目の順序を固定し、浮動小数点を含めない）のハッシュ。毎回全体から計算する。出目生成器と軌跡プールは、ホストだけが持つので含めない |
| 履歴のハッシュ（`historyHash`） | ロール履歴 | **連鎖ハッシュ**。記録ごとに `chainHash = hash(直前の chainHash + 正規化した記録)` を計算し、最新の記録の値を履歴のハッシュとする。記録を足すたびに1件分だけ計算すればよい |

- ハッシュ関数は、64bit の非暗号学的ハッシュ（例: xxHash64）にする。目的は不具合による食い違いの検出で、改ざん対策ではない（状態の持ち主はホストだけ）。Web Crypto の SHA-256 は非同期なので、イベントの当てはめと順序を合わせにくい
- 履歴を1,000件で切り詰めても、残っている最も古い記録の直前の値（`baseHash`）を持っておけば、残りの記録から履歴のハッシュを計算し直せる（H-6）
- 履歴をリセットしたら、連鎖はルーム ID とリセット回数から決まる初期値からやり直す

| 場面 | ゲストの判定 | 回復のしかた |
|---|---|---|
| イベントを受け取った | `version` が「手元 + 1」で、反映後のハッシュが一致 | 何もしない（通常） |
| `version` が飛んだ | 取りこぼし | `RequestCatchUp { sinceVersion }`。ホストは直近のイベント（推奨: 200件）を覚えておき、足りない分だけ送る。古すぎて残っていなければ全量を送る |
| ハッシュが一致しない | 食い違い（異常系） | `RequestFullResync { reason }`。ホストはルームの状態と**全履歴**を送り、ゲストは複製を丸ごと置き換える |
| ping を受け取った | ping に付いたハッシュと手元を比べる | 一致しなければ `RequestFullResync`。イベントが来ない間のずれも見つけるため |
| 再接続した | `Hello` で、手元の最新の記録の通し番号とその `chainHash` を送る | ホストは同じ通し番号の `chainHash` と比べ、一致すればそれより後の記録だけ、一致しなければ全履歴を送る |

- 全量の再読込でも、軌跡のバイナリは送らない（履歴の記録は軌跡の参照だけを持つ）。1,000件の記録だけなら 100〜300 KB 程度
- 全量の再読込が起きたことは、開発中はログに残す。食い違いはどこかに不具合があるしるしなので、原因を調べる手がかりにする

## 2. メッセージ定義（公開言語）

### 共通の封筒（Envelope）

封筒は、通信ライブラリ peer-ts-promise（[3 の通信ライブラリ](#通信ライブラリpeer-ts-promise)）が運ぶメッセージの中身として送る。コマンドとその応答（`command` / `reply`）の対応付けは、ライブラリの request/response に任せてよい（その場合 `requestId` はライブラリが持つ）。それ以外は、ライブラリの一方向の送信で運ぶ。

```ts
type Envelope =
  | { kind: "command"; protocol: 1; requestId: string; command: Command }
  | { kind: "reply"; protocol: 1; requestId: string; result: "accepted" | Rejected }
  | { kind: "event"; protocol: 1; version: number; event: DomainEvent; hashes: SyncHashes }
  | { kind: "catchUp"; protocol: 1; events: { version: number; event: DomainEvent; hashes: SyncHashes }[] }
  | { kind: "snapshot"; protocol: 1; version: number; hostSessionId: number; room: RoomSnapshot; history: HistorySnapshot | HistoryDiff; hashes: SyncHashes }
  | { kind: "trajectory"; protocol: 1; payload: ArrayBuffer }   // TrajectoryOffer
  | { kind: "trajectoryAck"; protocol: 1; hostSessionId: number; trajectoryId: number }
  | { kind: "notice"; protocol: 1; notice: Notice }
  | { kind: "readiness"; protocol: 1; ready: boolean }   // 準備中かどうか。version とハッシュの対象外
  | { kind: "ping"; protocol: 1; id: number; version: number; hashes: SyncHashes; ready: boolean }
  | { kind: "pong"; protocol: 1; id: number };

type SyncHashes = { stateHash: string; historyHash: string };  // 64bit を16進の文字列で
type HistorySnapshot = { full: true; baseHash: string; records: RollRecord[] };  // 各記録に chainHash を含む
type HistoryDiff = { full: false; afterSequenceNo: number; records: RollRecord[] };
```

- 軌跡以外のメッセージは、受け取った側でスキーマ検証してから使う（valibot や zod などを想定）
- 軌跡のバイナリは `TrajectoryCodec` でデコードし、ヘッダー（形式の版・ダイス数・フレーム数）と長さが合っているかを確かめる
- PeerJS は `serialization: "binary"` を使う。ArrayBuffer をそのまま送れ、大きなメッセージは約16KB 単位に自動で分割される

### ゲスト → ホスト（コマンド）

| コマンド | 内容 | 主な拒否理由 |
|---|---|---|
| `Hello` | `deviceId`, `name`（主プレイヤーの名前）, `formatVersion`, `lastVersion?`, `historyCursor?: { sequenceNo, chainHash }`, `cachedTrajectories?` | `PROTOCOL_MISMATCH`, `FORMAT_MISMATCH`, `ROOM_FULL`, `INVALID_NAME`, `GAME_IN_PROGRESS`（ゲーム中に知らない端末） |
| `AddPlayer` | なし（名前はホストが R-14 で付ける） | `ROOM_FULL`, `GAME_IN_PROGRESS` |
| `RemovePlayer` | `playerId` | `NOT_YOUR_PLAYER`, `FORBIDDEN`（主プレイヤー）, `GAME_IN_PROGRESS` |
| `Rename` | `playerId`, `name` | `NOT_YOUR_PLAYER`, `INVALID_NAME` |
| `RequestRoll` | `playerId` | `GAME_NOT_STARTED`, `NOT_YOUR_PLAYER`, `NOT_YOUR_TURN`, `ALREADY_ROLLED`, `ROLL_IN_PROGRESS`, `NOT_READY` |
| `EndTurn` | `playerId` | `NOT_YOUR_PLAYER`, `NOT_YOUR_TURN`, `REROLL_REQUIRED` |
| `Leave` | なし（端末ごと抜ける） | `GAME_IN_PROGRESS`（ゲーム中は退出できない。UI にも出さない。ホスト接続待ちのモーダルの「退出」は、ホストに何も送らずにソロに戻るだけなので、このコマンドは使わない） |
| `RequestCatchUp` | `sinceVersion` | ―（古すぎればホストが全量を送る） |
| `RequestFullResync` | `reason`（`HASH_MISMATCH` など）, 手元のハッシュ | ― |

- コマンドを送った端末は、接続（DataChannel）から分かる。ホストは接続ごとに `deviceId` を覚えておき、`playerId` がその端末のプレイヤーかを確かめる（R-13）。メッセージの中の `deviceId` を信じて判定はしない。
- 管理者操作（ゲームの開始・終了、スキップ、取り消して振り直させる、追加で振らせる、手番を戻す、強制退室、進行ルールを含む設定変更など）はホスト端末の中だけで実行するので、コマンドとしては定義しない。

### ホスト → ゲスト

| 種類 | 名前 | 内容 |
|---|---|---|
| `snapshot` | `Welcome` | 参加・再接続時のルームと履歴（参加時は全履歴、再接続時は一致していれば差分）、`hostSessionId`、ハッシュ |
| `snapshot` | `FullResync` | 全量の再読込への応答。ルームの状態と全履歴、ハッシュ |
| `catchUp` | ― | 取りこぼしたイベントの列 |
| `event` | 各ドメインイベント | [03](./03-domain-model.md) のうち「全員」に配るもの。出目生成器の中身は含めない |
| `reply` | ― | コマンドの受付結果。拒否なら理由コード |
| `trajectory` | `TrajectoryOffer` | 軌跡のバイナリ（ヘッダー＋フレーム＋衝突イベント）。形式は [09](./09-trajectory-distribution.md) |
| `notice` | `Kicked` | 強制退室の通知（このあと切断する） |
| `notice` | `RoomClosed` | ホストがルームを閉じた通知 |

### ゲスト → ホスト（受信確認）

| 名前 | 内容 |
|---|---|
| `TrajectoryAck` | `{ hostSessionId, trajectoryId }`。軌跡をデコードしてキャッシュに入れたら返す。ホストはこれで、その端末を `deliveredTo` に加える |

### 拒否理由コード

`ROOM_FULL` / `GAME_IN_PROGRESS` / `GAME_NOT_STARTED` / `INVALID_TOKEN` / `PROTOCOL_MISMATCH` / `FORMAT_MISMATCH` / `INVALID_NAME` / `NOT_YOUR_PLAYER` / `NOT_YOUR_TURN` / `ALREADY_ROLLED` / `REROLL_REQUIRED` / `ROLL_IN_PROGRESS` / `NOT_READY` / `FORBIDDEN` / `NOT_JOINED`

UI はこのコードから日本語のメッセージを表示する。参加時の `GAME_IN_PROGRESS` は「ゲーム中のため接続失敗」と表示する（招待に期限はないので、ゲーム中に新しい端末が来たとき、ゲーム中に強制退室された端末が戻ろうとしたときに出る。[Q-25](./08-open-questions.md)）。

### 通信の前提

- 接続時の `metadata` に `inviteToken` を入れ、ホストが照合する（旧実装と同じ）
- ping は10秒ごと。3回続けて応答がなければ切断とみなす。DataChannel が閉じたら、ping を待たずに切断とみなす
- ゲストの再接続は、1秒・2秒・4秒・8秒と間隔を延ばし、その後は10秒ごとに試し続ける。回数の上限は設けない（ホストが戻るまで「ホスト接続中...」のモーダルを出す。[04 の 1.1](./04-state-machines.md)）
- コマンドの応答待ちは5秒でタイムアウトにする
- DataChannel は「信頼性あり・順序保証あり」で使う（PeerJS の既定）。`DiceRolled` の直前に送った軌跡は、必ず先に届く
- ロールの演出中は、ホストは新しい軌跡の事前配信を止める（準備中を解くための配信は止めない）
- 準備中かどうか（T-9）が変わったら、ホストは全員に `readiness` を送る。`Welcome` と ping にも入れる（[09 の 4](./09-trajectory-distribution.md)）

## 3. レイヤ構成

```plantuml
@startuml
skinparam componentStyle rectangle
top to bottom direction

package "UI (Vue)" as UI {
  [画面コンポーネント] as Pages
  [composables\nuseRoom / useRoll / useLink] as Composables
}

package "アプリケーション層" as APP {
  [HostRoomService\n（コマンド処理・イベント配信）] as HostSvc
  [HostTrajectorySupplyService\n（軌跡の作成・プール・事前配信）] as SupplySvc
  [GuestRoomClient\n（コマンド送信・複製の更新）] as GuestSvc
  [GuestTrajectoryReceiver\n（軌跡の受信・受信確認）] as Receiver
  [RoomReplica\n（読み取り用の状態）] as Replica
  [RollPlayback\n（キャッシュ確認・再生指示・保存・見直し）] as Playback
  interface "Transport" as PortTransport
  interface "RoomStore" as PortStore
  interface "GuestSessionStore" as PortGuestStore
  interface "PreferencesStore" as PortPref
  interface "PhysicsSimulator" as PortSim
  interface "TrajectoryCache" as PortCache
  interface "TrajectoryArchive" as PortArchive
  interface "StagePlayer" as PortStage
}

package "ドメイン層（純粋な TS）" as DOMAIN {
  [Room] as DRoom
  [OutcomeGenerator] as DGen
  [TrajectoryPool] as DPool
  [RollHistory] as DHist
  [RollService] as DRollSvc
}

package "アダプタ層" as ADAPTER {
  [PeerJsTransport\n（peer-ts-promise を使う）] as PeerJs
  [LocalTransport\n（ソロ・テスト用）] as LocalT
  [LocalStorageRoomStore] as LSRoom
  [LocalStorageGuestSession] as LSGuest
  [LocalStoragePreferences] as LSPref
  [CannonWorkerSimulator\n（Web Worker + cannon-es）\nホストのみ] as Sim
  [TrajectoryCodec\n（量子化・バイナリ変換）] as Codec
  [InMemoryTrajectoryCache] as Cache
  [IndexedDbTrajectoryArchive] as Archive
  [ThreeStagePlayer\n（three.js。上面の合計を知らせる）] as Stage
  [SoundPlayer\n（WebAudio）] as Sound
}

package "vendor/（別のリポジトリのビルド成果物）" {
  [peer-ts-promise\n（PeerJS の Promise・TS 対応）] as PTP
}

Pages --> Composables
Composables --> HostSvc
Composables --> GuestSvc
Composables --> Replica
Composables --> Playback

HostSvc --> DRollSvc
HostSvc --> DRoom
HostSvc --> SupplySvc : 参加・在室・ダイス数の変化を通知\n準備中かどうかを問い合わせる
SupplySvc --> DPool
SupplySvc --> PortSim
SupplySvc --> PortCache
SupplySvc --> PortTransport
GuestSvc --> Replica
GuestSvc --> PortGuestStore
Receiver --> PortCache
Receiver --> PortTransport
Playback --> PortCache
Playback --> PortArchive
Playback --> PortStage
DRollSvc --> DRoom
DRollSvc --> DGen
DRollSvc --> DPool
DRollSvc --> DHist

HostSvc --> PortTransport
GuestSvc --> PortTransport
HostSvc --> PortStore
Composables --> PortPref

PeerJs ..|> PortTransport
PeerJs --> PTP
LocalT ..|> PortTransport
LSRoom ..|> PortStore
LSGuest ..|> PortGuestStore
LSPref ..|> PortPref
Sim ..|> PortSim
Cache ..|> PortCache
Archive ..|> PortArchive
Stage ..|> PortStage
Sim --> Codec
Cache --> Codec
Stage --> Sound
@enduml
```

### 依存の向き

- 依存は「UI → アプリケーション → ドメイン」の一方向。ドメインは何にも依存しない
- 外部の技術（PeerJS、localStorage、Web Worker、cannon-es、three.js）は、アプリケーション層が定義するインターフェース（ポート）をアダプタが実装する形にする
- 通信ライブラリ peer-ts-promise はアプリの外の部品として扱い、アプリのどの層にも依存させない。アプリから使うのは `PeerJsTransport` だけ（下の「通信ライブラリ」）
- DI コンテナは使わない。起動時に組み立てる関数（composition root）で、アダプタを作ってサービスに渡す
- ゲストとして起動した端末では、`CannonWorkerSimulator` を作らない（cannon-es のコードも読み込まないよう、動的 import にする）
- **物理シミュレーションはホストの Web Worker の中でだけ実行する。演出の再生は、ホストもゲストと同じ `RollPlayback` → `TrajectoryCache` → `StagePlayer` の経路で行う**（[09 の実装上の原則 I-1〜I-5](./09-trajectory-distribution.md)）。具体的には次のとおり
  - `cannon-es` を import できるのは `src/adapters/physics/worker/` の中だけ（ESLint の `no-restricted-imports` で強制する）
  - `PhysicsSimulator` はエンコード済みの `ArrayBuffer` とメタ情報だけを返す
  - `HostTrajectorySupplyService` は、作った軌跡を必ず自分の `TrajectoryCache` に入れる
  - `RollPlayback` はホストかどうかで分岐しない
  - `npm run build` の後に、メインのバンドルに `cannon-es` が含まれていないことを検査する

### 主なポート

| ポート | 役割 | 実装 |
|---|---|---|
| `PhysicsSimulator` | `simulate(seed, diceCount) → 軌跡（エンコード済みのバイナリとメタ情報）\| 失敗`。ホストだけが使う | `CannonWorkerSimulator`（Worker 内で120Hz で記録し、30〜60Hz に間引いて量子化する） |
| `TrajectoryCache` | 軌跡 ID でバイナリを保存・取得・削除する。`hostSessionId` が変わったら全部消す | `InMemoryTrajectoryCache` |
| `TrajectoryArchive` | 再生が終わった軌跡を `rollId` で保存・取得する。保存済みの `rollId` の一覧を返す。全部消す（ゲームの開始・履歴のリセット）。保存・取得した `ArrayBuffer` への参照を持ち続けない（[09 の 6](./09-trajectory-distribution.md) の A-1〜A-5） | `IndexedDbTrajectoryArchive` |
| `StagePlayer` | デコードした軌跡と見せる出目を受け取り、面の回転を足して再生し、終わったら Promise を解決する。中断されたら最後の姿勢まで飛ばす。面の配置（どの軸がどの面か）は描画と物理の取り決めなので、面の回転は描画の側で求める。描いた姿勢の上面の合計が変わったら知らせ（`onTopSum`）、`RollPlayback` が転がり中の状態に入れる。合計カード（`SumCard`）は画面の部品で、その状態から出す（軌跡が届かず演出できなかったときも、確定した合計を出せるようにするため） | `ThreeStagePlayer`（補間・飛ばし・面の回転・衝突音）。3D ができるまでは、軌跡の長さだけ待つ `HeadlessStagePlayer` |
| `Transport` | 封筒の送受信、接続・切断の通知 | `PeerJsTransport` / `LocalTransport` |
| `RoomStore` | ホストのルームの状態・履歴・出目生成器・招待を保存し、リロード後に読む | `LocalStorageRoomStore` |
| `SoloStore` | ソロの状態・履歴・出目生成器を保存し、リロード後に読む（ホストの保存とは別のキー） | `LocalStorageSoloStore` |
| `ClipboardWriter` / `FileSaver` / `ShareSheet` / `QrScanner` / `WakeLock` | ブラウザ固有の機能。`WakeLock` はホストかゲストの間だけ画面のスリープを止める（[04 の 1](./04-state-machines.md)）。アプリ化のときに MAUI 側の実装に差し替える（[4.8](#48-アプリ化net-mauiを見据えた設計)） | ブラウザ実装（`navigator.clipboard`、`Blob` と `<a download>`、Web Share、カメラ、Screen Wake Lock） |
| `GuestSessionStore` | ゲストの招待・ルームの複製・履歴の複製・`version`・`hashes`・端末の状態を保存し、リロード後に読む。退出・強制退室・ルームの終了・再接続の拒否で消す（[04 の 1.2](./04-state-machines.md)） | `LocalStorageGuestSession` |

Worker からは軌跡を ArrayBuffer の Transferable で受け取り、UI スレッドでのコピーを避ける。

### 通信ライブラリ（peer-ts-promise）

旧実装の `src/plugins/peer-ts-promise/` は、最終的に **PeerJS の Promise 対応・TypeScript 対応版として公開できるライブラリ**にする。そのため、peer-dice-roll のドメインやアプリの都合に依存させない。ほかの移植対象（[README の「旧実装から引き継ぐもの」](./README.md)）とは扱いが違い、ドメインオブジェクトに合わせて作り直すことはしない。

| 項目 | 決まり |
|---|---|
| 置き場所 | ライブラリは別のリポジトリ（`fumiaki-nakamura/peer-ts-promise`）で作り、独自の `package.json`・型定義・テスト・README・ライセンスを持たせる。アプリには、そのビルド成果物を `vendor/peer-ts-promise/` に置いて取り込む（`file:./vendor/peer-ts-promise`）。どのコミットから作ったかと更新の手順は `vendor/peer-ts-promise/VENDORED.md` に書く（2026-11-07 の決定。npm への公開や private なリポジトリの用意をせずに済み、`npm install` だけで動く。当初の `packages/` の npm workspaces 案から変えた） |
| 依存の向き | アプリ → ライブラリの一方向。ライブラリはアプリを知らない（別のリポジトリなので import できない）。アプリでライブラリを import してよいのは `adapters/peerjs/`（`PeerJsTransport`）だけ（ESLint で検査する） |
| 持つもの | 汎用の部品だけ: 型付きの request/response、一方向の送信と全員への送信、ping と往復時間、接続の受け入れと管理、再接続、エラーの直列化 |
| 持たないもの | ルーム・プレイヤー・手番・軌跡・ハッシュ・版の照合など、peer-dice-roll の概念。これらは封筒（2章）としてアプリ側で定義し、ライブラリの上に載せる |

**公開できるようにするために直すこと**（アプリの要件から出てきたものも含むが、どれも汎用の機能として作る）

| # | 直すこと | 旧実装の状態 | 必要になる理由 |
|---|---|---|---|
| L-1 | アプリのコードへの依存をなくす | `Connection.ts` がアプリ側の `Task` を import している | 単独で公開できない |
| L-2 | PeerJS のオプション（Peer ID、シグナリングサーバ、ICE サーバなど）を外から渡せるようにする | `new Peer()` を引数なしで呼んでいる | ホストの Peer ID の固定（[Q-07](./08-open-questions.md)）、将来の TURN と自前のシグナリング（[Q-16](./08-open-questions.md)） |
| L-3 | 接続を受け入れるかどうかを、利用側が判定できるフックにする。断るときは理由を送ってから閉じる | `metadata` の `server`・`token` の照合と最大9台が埋め込まれていて、断るときは理由を送らずに閉じる | 招待トークン・満員・版の照合・ゲーム中の拒否はアプリが決める（`INVALID_TOKEN` など） |
| L-4 | 一方向の送信（応答を待たない送信と、全員への送信）を足す | request/response と、全員に request して応答を集める `broadcast` だけ | イベント・軌跡・準備中の通知は応答が要らない |
| L-5 | バイナリ（`ArrayBuffer`）をそのまま送れることを確かめ、テストする | 確かめていない | 軌跡の配信 |
| L-6 | タイムアウト・ping の間隔・再接続の方針（間隔と回数の上限）・接続数の上限を設定にする | 5秒・10秒・1→2→4→8秒・9台が埋め込まれている | アプリの再接続は回数の上限なし（[04 の 1.1](./04-state-machines.md)） |
| L-7 | 黙って止まらない。致命的なエラーは型付きのイベントで知らせる。Peer を作り直しても ID とイベントの購読が消えないようにする | `destroy()` するだけで通知しない。作り直すと ID が変わり、購読も消える | 利用側が「接続失敗」などを表示するため |
| L-8 | リスナーの消し忘れなどの細かい漏れを直す | `waitAvailable` のタイムアウトで `off()` しない、など | |
| L-9 | ブラウザ以外の都合を持ち込まない: `NodeJS.Timeout` の型、`requestAnimationFrame`、`console` への直接の出力をやめる（ログは差し替えられるようにする） | 混在している | 公開するライブラリとして、使う環境とログの扱いを利用側が決められるようにする |
| L-10 | 単体テスト（PeerJS を偽物に差し替える）と、使い方の README を用意する | ない | 公開するため |

公開する時期・パッケージ名・ライセンスの詳細は、アプリの MVP の後で決める。

### ディレクトリ構成案

```
vendor/
└── peer-ts-promise/        # 通信ライブラリのビルド成果物（別のリポジトリで作る。手で直さない）
src/
├── domain/                 # ドメイン層（Vue・ブラウザ API に依存しない）
│   ├── room/               #   Room, Player, Turn, DiceSettings
│   ├── outcome/            #   OutcomeGenerator, 各方式, BagState
│   ├── trajectory/         #   TrajectoryPool, PooledTrajectory
│   ├── history/            #   RollHistory, RollRecord, OutcomeStats
│   └── shared/             #   DeviceId, PlayerId, DiceOutcome, TrajectoryId などの値オブジェクト
├── application/            # ユースケース・ポート・複製
│   ├── host/               #   HostRoomService, HostTrajectorySupplyService
│   ├── guest/              #   GuestRoomClient, GuestTrajectoryReceiver, RoomReplica
│   ├── playback/           #   RollPlayback
│   ├── export/             #   HistoryExport（クリップボード用テキストと CSV の整形。純粋な関数）
│   ├── protocol/           #   Envelope・コマンド・イベントの型とスキーマ
│   └── ports/              #   Transport, RoomStore, SoloStore, GuestSessionStore, PreferencesStore, PhysicsSimulator, TrajectoryCache, TrajectoryArchive, StagePlayer
├── adapters/
│   ├── peerjs/             #   PeerJsTransport, Invitation
│   ├── local/              #   LocalTransport
│   ├── storage/            #   localStorage 実装、IndexedDbTrajectoryArchive（どれも VITE_STORAGE_PREFIX の接頭辞を付ける）
│   ├── platform/           #   ClipboardWriter, FileSaver, ShareSheet, QrScanner, WakeLock のブラウザ実装（アプリ化で差し替える。4.8）
│   ├── physics/            #   CannonWorkerSimulator（Worker を起動して結果を受け取る側。ホストのみ）
│   │   └── worker/         #     Worker の中身。物理パラメータ・シミュレーション・エンコード。cannon-es を import できるのはここだけ
│   ├── trajectory/         #   TrajectoryCodec, InMemoryTrajectoryCache, FormatVersion
│   ├── stage/              #   ThreeStagePlayer、ダイスのメッシュ（旧 DiceWorld から移植）
│   └── sound/              #   WebAudioSoundPlayer と衝突音の計算（旧 SoundManager・SoundProvider から移植）
├── ui/                     # Vue コンポーネント・composables。合計カード（SumCard。旧 NumberCard から移植）
│   └── i18n/               #   言語ごとの文言（ja を基準に、ほかの言語のキーの過不足を型で検査する。4.6）
└── main.ts                 # composition root
```

### テスト方針

| 層 | テストの種類 | 例 |
|---|---|---|
| ドメイン | 単体テスト（Vitest） | 手番の遷移、R-1〜R-28 の各ルール、バッグの分布と補充、`TrajectoryPool` の取り出し順・配信状況・準備中の判定（T-1〜T-9） |
| アプリケーション | `LocalTransport` と偽の `PhysicsSimulator` を使った結合テスト | ホスト1台とゲスト3台を同じプロセスで動かし、参加・事前配信・ロール・後からの接続・再接続を確かめる。1台複数人（ホストとゲストでの複製、フリーでの選択、複製したプレイヤーごとの再接続）も含める |
| 文言 | 型検査と単体テスト | 全言語でキーがそろっていること。通信のメッセージと保存データに表示用の文言が入っていないこと（4.6） |
| 履歴の書き出し | 単体テスト（Vitest） | CSV のクオート・改行・BOM、`=` などで始まる名前の無害化、ダイス数が混在する記録の列、振り直し前の記録の印、いなくなったプレイヤーの名前 |
| 軌跡コーデック | 単体テスト（Vitest） | エンコードしてデコードした結果の誤差が、位置 0.00025・角度 0.2° 以内に収まること。壊れたバイナリを拒否すること |
| 再生の経路 | 結合テスト（Vitest） | 同じ軌跡のバイナリを、ホスト役とゲスト役の `RollPlayback` に渡し、`StagePlayer`（偽物）に渡る姿勢の列が完全に一致すること。再生後に軌跡が軌跡保存庫に移り、軌跡キャッシュから消えること。`GameStarted` で保存庫が空になること。見直しで同じ姿勢の列が再生されること |
| メモリ | 手動確認（DevTools のヒープスナップショット） | ロールと見直しを数百回続けても、`ArrayBuffer` の総量が軌跡キャッシュの上限程度にとどまること（PoC と、リリース前に1回） |
| バンドル | ビルド後の検査スクリプト | メインのチャンクに `cannon-es` が含まれず、Worker のチャンクにだけ含まれること |
| アダプタ | 手動確認、一部は E2E | PeerJS の実接続と帯域、QR の読み取り、3D 再生のフレームレート（PoC）。対応環境（4.4）の iOS Safari と Android Chrome、それぞれ最新と1つ前の版で確認する |

## 4. 公開と実行環境

### 4.1 公開先（[Q-26](./08-open-questions.md) の決定）

個人アカウントの GitHub Pages で公開する（`https://<アカウント>.github.io/<リポジトリ名>/`）。独自ドメインは使わない。

| 項目 | 決まり | 理由 |
|---|---|---|
| 配信 | 静的ファイルだけ。サーバの処理はない | シグナリングは PeerJS 公開サーバ（[Q-16](./08-open-questions.md)）、端末どうしは直接通信なので、配信元は関わらない |
| HTTPS | GitHub Pages の既定で HTTPS | クリップボード・Web Worker・IndexedDB などを制限なく使える |
| ページ | 1枚だけ。招待はクエリパラメータ（`?h=<ホストの Peer ID>&t=<招待トークン>`）で渡す | GitHub Pages はパスの振り分け（リライト）ができず、存在しないパスは 404 になる |
| `base` | Vite の `base` にリポジトリのパスを設定する（環境変数 `VITE_BASE_PATH`） | プロジェクトサイトはサブパスで配信されるため |
| キャッシュ | 約10分で固定（ヘッダーは設定できない） | 公開直後は新旧の版が混ざり得る。版が違う端末は参加時に拒否して再読み込みを促す（`PROTOCOL_MISMATCH` / `FORMAT_MISMATCH`）。資産のファイル名には Vite がハッシュを付ける |
| 公開範囲 | 誰でも見られる | 無料プランの GitHub Pages のため |
| 公開の手順 | GitHub Actions（`.github/workflows/deploy-pages.yml`）。`main` に push するたびに、リント・テスト・型検査を通してからビルドして公開する。`VITE_BASE_PATH`・`VITE_PUBLIC_URL` は Pages の設定から組み立てる。初回だけ、リポジトリの Settings > Pages で Source を「GitHub Actions」にする（[Q-58](./08-open-questions.md)）。効果音を耳で確かめるまで（[Q-56](./08-open-questions.md)）は、リポジトリの変数 `PAGES_DEPLOY_ENABLED` を `true` にせず、検査とビルドだけを動かす | 手でビルドして置くと、テストを通っていない版や、環境変数を間違えた版を公開しかねない |

### 4.2 保存のキーの接頭辞

独自ドメインを使わないので、同じアカウントのほかのリポジトリのページと**オリジンを共有する**（localStorage・IndexedDB が共通になる）。衝突を避けるため、保存に使う名前にはすべて接頭辞を付ける。

| 項目 | 決まり |
|---|---|
| 指定方法 | 環境変数 `VITE_STORAGE_PREFIX`。ビルド時に埋め込む |
| 公開での値 | `peer-dice-roll`。公開する URL のパス（`/peer-dice-roll/`）とそろえる（[Q-58](./08-open-questions.md)）。使える文字は英数字・ハイフン・下線の1〜32文字なので、`/` は付けない |
| 未指定のとき | ビルドを失敗させる（接頭辞なしで保存してしまうのを防ぐ） |
| 付ける対象 | localStorage のキー（`<接頭辞>:room`・`<接頭辞>:solo` など）、IndexedDB の DB 名（`<接頭辞>-trajectories` など）、Service Worker のキャッシュ名（4.5） |
| 実装 | 接頭辞を付けるのはストレージのアダプタ（`LocalStorageRoomStore`・`LocalStorageSoloStore`・`LocalStorageGuestSession`・`LocalStoragePreferences`・`IndexedDbTrajectoryArchive`）だけ。アプリケーション層とドメインは接頭辞を知らない |
| 変えたとき | 前の接頭辞で保存したデータは読めなくなる（ルームの続き・ゲストの保存・設定が消えたのと同じ）。接頭辞は公開後は変えない |
| しないこと | `localStorage.clear()` は使わない（ほかのリポジトリのページのデータまで消すため）。消すときは自分の接頭辞のキーだけを消す |

接頭辞は衝突を避けるためのもので、ほかのページから読まれるのを防ぐものではない。保存しているのはルームの状態と履歴だけで、秘密にすべき情報はない（招待トークンは、招待を持っている人しか参加できないようにするためのもので、漏れてもルームに入れるだけ）。

### 4.3 環境変数

| 変数 | 内容 | 例 |
|---|---|---|
| `VITE_STORAGE_PREFIX` | 保存のキーの接頭辞（必須） | `peer-dice-roll` |
| `VITE_BASE_PATH` | 配信のサブパス | `/peer-dice-roll/` |
| `VITE_PUBLIC_URL` | 招待リンクの元になる公開 URL | `https://<アカウント>.github.io/peer-dice-roll/` |
| `VITE_TRAJECTORY_POOL_SIZE` | 軌跡プールの容量（現在のダイス数の分。最小2）。最後の動作確認で調整する（[09 のプールの方針](./09-trajectory-distribution.md)） | `3` |
| `VITE_ROLL_START_DELAY_MS` | ホストが自分の再生の開始を遅らせる時間（ホストからゲストへの片道の遅延の見込み）。最後の動作確認で調整する（[09 の 5](./09-trajectory-distribution.md)） | `20` |

招待リンクは `location` から組み立てず、`VITE_PUBLIC_URL` から組み立てる。アプリ化したとき、アプリの中のページの URL は公開 URL ではないため（4.8）。

### 4.4 対応環境（[Q-17](./08-open-questions.md) の決定）

スマホを優先し、主要な OS と、その OS の公式ブラウザに対応する。版は最新の2メジャー版程度を目安にする（厳密には区切らない）。

| 区分 | OS | ブラウザ | 対応の程度 |
|---|---|---|---|
| スマホ（優先） | iOS | Safari | すべての機能を動作確認する |
| スマホ（優先） | Android | Chrome | すべての機能を動作確認する |
| PC | Windows | Edge | 表示が崩れず、遊べること |
| PC | macOS | Safari | 表示が崩れず、遊べること |

- iOS の Chrome などのブラウザは、中身が Safari と同じエンジン（WebKit）なので、Safari の確認で代える。PC の Chrome も、Edge と同じエンジン（Chromium）なので Edge の確認で代える
- Firefox や Samsung Internet などは、動けばよい扱いにする（確認しない・不具合を直す対象にしない）
- ビルドの対象（Vite の `build.target`）は Vite の既定（広く使える機能の範囲）のままにし、対応環境より新しい構文や API を使うときは、上の環境で使えるかを確かめる
- 起動時に、通信に必要な機能（`RTCPeerConnection`）と IndexedDB があるかを確かめる。通信の機能がなければ、ルームの作成と参加を出さず「このブラウザでは対戦できません」と表示する（ソロは使える）。招待リンクから開いたときや、ホスト・ゲストの保存があるときも、つなぎに行かずソロのまま始める。IndexedDB がなければ、再生済みの軌跡を保存しない（見直せないだけ。[09 の 6](./09-trajectory-distribution.md)）
- 安全なコンテキスト（HTTPS）が必要な機能（カメラ・クリップボード・スリープ抑止）は、GitHub Pages（4.1）と開発サーバ（mkcert の HTTPS。旧実装と同じ）で満たす
- QR の読み取りは、iOS の Safari に標準の読み取り機能（`BarcodeDetector`）がないので、旧実装と同じく JS のライブラリ（qr-scanner など）を使う

### 4.5 PWA（[Q-18](./08-open-questions.md) の決定）

MVP から PWA にする。ホーム画面に追加でき、ソロはオフラインでも使える。

| 項目 | 決まり | 理由・補足 |
|---|---|---|
| 実装 | `vite-plugin-pwa`（Workbox）で Service Worker とマニフェストを作る | Vite と組み合わせる定番。ビルドした資産の一覧から事前キャッシュを自動で作る |
| スコープ | `VITE_BASE_PATH`（例: `/peer-dice-roll/`） | オリジンを同じアカウントのほかのページと共有しているので、スコープをサブパスに限る（4.2） |
| キャッシュ名 | `VITE_STORAGE_PREFIX` の接頭辞を付ける | ほかのページの Service Worker と衝突させない（4.2） |
| オフライン | アプリ本体（HTML・JS・CSS・3D の素材・物理演算の Worker）を事前キャッシュし、ソロはオフラインで動く。ルームの作成と参加はネットが必要（シグナリング）なので、オフラインの間はボタンを無効にする | |
| 更新 | 新しい版を見つけたら、更新のアイコンを出して利用者に任せる。ゲーム中は自動で再読み込みしない。ソロかゲーム開始前で、利用者が押したら更新する。次に起動したときにも反映される | 勝手に再読み込みすると遊んでいる最中に切れる |
| 版の食い違い | 参加時に `PROTOCOL_MISMATCH` / `FORMAT_MISMATCH` で拒否されたら、更新を確かめてから再読み込みする。1分のうちに読み込み直したばかりなら繰り返さず、理由を出す（ゲストの保存から自動で参加し直す端末が、同じ食い違いで読み込み直しを繰り返さないように） | 古い版がキャッシュに残っていても、確実に新しい版にする |
| マニフェスト | `display: standalone`、`orientation: portrait`（4.7 の U-8）、アイコン（192・512 px、マスカブル）、`apple-touch-icon`。名前は言語に依存しない短い名前にする | マニフェストは1つの言語しか持てないため（4.6） |
| インストールの案内 | Android の Chrome は、インストールできるときにインストールのアイコンを出す（`beforeinstallprompt`）。iOS はその仕組みがないので、「共有 → ホーム画面に追加」の手順を図で案内する | iOS 26 の Safari では、共有はアドレスバーの横の「…」の中にある。どちらの版でも分かるよう、「…」と共有ボタンの両方を書く。図は Safari の画面を写さず、押すボタンの形と名前だけを描く |

**iOS で気を付けること**

- ホーム画面に追加したアプリは、Safari とは**別の保存領域**になる。Safari で参加していたルームの続きや設定は、ホーム画面のアプリには引き継がれない
- QR やリンクの招待は、ホーム画面のアプリではなく Safari で開く（iOS はリンクをホーム画面のアプリに渡さない）。そのため、ゲストは招待を Safari で開くのが基本になる。Android はインストールしたアプリでリンクを開ける場合がある
- ホーム画面のアプリは、7日間開かないと保存を消す Safari の仕組みの対象外になる（4.1 の注意点がなくなる）
- ホーム画面のアプリで、画面のスリープ抑止（Screen Wake Lock）が効くかは PoC で確かめる

### 4.6 多言語化（[Q-19](./08-open-questions.md) の決定）

表示の言語を切り替えられるようにする。MVP では日本語と英語を用意する。

| 項目 | 決まり | 理由・補足 |
|---|---|---|
| 実装 | `vue-i18n` | Vue 3 の定番。複数形・日時の書式も扱える |
| 既定の言語 | ブラウザの言語（`navigator.languages`）が日本語なら日本語、それ以外は英語 | |
| 切り替え | 端末の設定（`DevicePreferences`）で選ぶ。端末ごとに保存する | |
| 端末ごとに違う言語 | 同じルームで端末ごとに別の言語を使ってよい。**通信と保存には表示用の文言を一切入れない**。拒否理由はコード（`GAME_IN_PROGRESS` など）、イベントはデータだけを送り、各端末が自分の言語で文言にする | ホストの言語がゲストに漏れないようにするため |
| 翻訳しないもの | プレイヤー名（利用者が入れた文字列）。複製の名前に付ける `(2)` などは言語に依存しない | |
| 日時・数値 | `Intl` で端末の言語に合わせる。CSV の日時は ISO 8601 のまま（言語に依存させない） | |
| 書き出し | クリップボードのテキストと CSV の見出しは、書き出した端末の言語にする | |
| 文言の置き場所 | `src/ui/i18n/` に言語ごとのファイル。日本語を基準にし、ほかの言語のキーの過不足を型で検査する（キーが足りなければ型エラー） | 翻訳漏れをビルドで見つけるため |
| 読み込み | 既定の言語だけを最初に読み、ほかの言語は切り替えたときに読み込む | 初回の読み込みを小さくする |
| 右から左に書く言語 | 対象外 | |

### 4.7 表示の方針（アイコン中心）

分かりやすいアイコンで示せるところは、極力文字を出さず、すっきりした今風の見た目にする。文字が減るので、翻訳の量も減る。

| # | 決まり | 例 |
|---|---|---|
| U-1 | 意味が広く通じる操作は、**アイコンだけ**で示す | 設定（歯車）、履歴（時計）、共有、QR、コピー、ダウンロード、効果音の ON/OFF（スピーカー）、閉じる（×）、並び替え（つまみ）、説明（？）、インストール、更新 |
| U-2 | 状態もアイコンと色で示す。色だけに頼らず、形も変える | ホスト（王冠）、手番（矢印やハイライト）、オンライン・オフライン（形の違う印）、接続品質（電波の本数） |
| U-3 | ダイスの目は、数字ではなく目（ピップ）の絵でも示す | 履歴の出目 |
| U-4 | **取り消せない操作、意味を取り違えると困る操作は、アイコンに文字を添える**。確認ダイアログは必ず文章で書く | 「取り消して振り直す」と「追加で振る」（見分けが要るため。[04 の 2.1](./04-state-machines.md)）、強制退室、履歴のリセット、ゲームの開始・終了、退出 |
| U-5 | アイコンだけのボタンにも、必ず読み上げ用の名前（`aria-label`、翻訳する）を付ける。PC ではマウスを重ねると名前を出す | 画面読み上げと、アイコンの意味が分からない人のため |
| U-6 | タップの領域は 44 px 以上 | スマホで押しやすくするため |
| U-7 | アイコンは1つのセットにそろえる。Lucide（`@lucide/vue`。ISC ライセンス、使う分だけバンドルに入る）を使う。アイコンだけのボタンは `IconButton` で作り、U-5 の名前を必ず付ける | 線の太さと雰囲気をそろえる。ライセンスはクレジット（UC-24）に載せる（直接の依存なので、ビルドで自動的に並ぶ） |
| U-8 | **画面は縦向きだけ**（[Q-27](./08-open-questions.md)）。スマホを横にしたら、回転を促すアイコンを重ねて出す。PC など横長の画面では、スマホの幅の縦長の領域を中央に置く。「横にしたスマホ」は、横長で、高さが 500px 以下で、指で操作する画面（`(orientation: landscape) and (max-height: 500px) and (pointer: coarse)`）とみなし、CSS だけで出し分ける。横にしたタブレットは高さがあるので、PC と同じく中央に置く | 横向きのレイアウトを作らない分、作りと確認を減らせる。ブラウザ（特に iOS の Safari）は向きを固定できないので、表示で促す。インストールしたアプリ（Android）は、マニフェストの `orientation: portrait` で縦に固定される |
| U-9 | **ふだんの画面は、スクロールせずに1画面に収める**。いつも見せるのは、3D のダイス、結果、「ダイスを振る」「手番を終える」（ゲーム開始前のホストは「ゲームを開始」も）だけ。ほかは下のタブ（ルーム・ダイス設定・プレイヤー・履歴）と右上の設定から開くシート（`BottomSheet`）に分け、今できないことのタブは出さない。**履歴だけは画面を覆わず、ダイスの下に並べる**（一度に見えるのは5件ほど。その間は結果・ボタン・タブを隠す）。統計は履歴の「統計」から重ねて出す | よく使う操作を、いつも同じ場所で押せるようにするため。履歴は、見直しの演出を見ながら続けて選べるようにするため（2026-12-27） |
| U-10 | **操作が失敗した理由は、画面の上に重ねて短い間だけ出す**（`ErrorToast`）。×で閉じられ、8秒で自動で消える。触れている間は消さない。入力欄のそばに出す誤り（名前など）と、選ばないと進めないもの（参加できなかったときなど）は、これまでどおりその場所やダイアログに出す | 画面の高さを使わず、シートを開いていても見えるようにするため（2026-12-27） |

### 4.8 アプリ化（.NET MAUI）を見据えた設計

今すぐではないが、.NET MAUI の WebView（`HybridWebView` など）で、この Web アプリを包んだアプリにすることを見据える。MVP の段階では次のことだけ守り、アプリ化のときに作り直さずに済むようにする。

| # | 決まり | 理由 |
|---|---|---|
| M-1 | ブラウザ固有の機能は、ポートの裏に置く: クリップボード（`ClipboardWriter`）、ファイルの保存（`FileSaver`。CSV の書き出し）、共有（`ShareSheet`。Web Share）、QR の読み取り（`QrScanner`。カメラ）、画面のスリープ抑止（`WakeLock`） | WebView では `<a download>` によるファイル保存や Web Share が動かないことが多い。アプリ化のときは、MAUI 側の機能を JS ブリッジ経由で呼ぶ実装に差し替える |
| M-2 | 招待リンクは常に公開 URL（`VITE_PUBLIC_URL`）で作る | アプリを持っていない人もブラウザで参加できるようにするため。アプリの中のページの URL（`https://0.0.0.1/` や `app://…`）は外から開けない |
| M-3 | ブラウザ版とアプリ版が同じルームで遊べることを前提にする。通信の版（`protocol`）とデータ形式の版（`formatVersion`）は、上げるときに互換性を意識する | アプリはストアの審査があるので、Web 版より更新が遅れる。版が違うと参加できない |
| M-4 | ドメインとアプリケーション層は、ブラウザの API に直接触れない（今の方針どおり） | WebView でもそのまま動かすため |

**Web 資産の持ち方**（[Q-55](./08-open-questions.md) の決定）

Web 資産（ビルドした HTML・JS・CSS・素材）は**アプリに同梱する**。オフラインでもソロが使え、起動も速い。
同梱だけだとストアの審査のぶん更新が遅れるので、アプリを作り込む段階で**アプリ内の更新機能**を入れ、最新版をダウンロードして端末に保存し、オフラインでもその版で動くようにする。

| 項目 | 方針（アプリ化のときに詳細を決める） |
|---|---|
| 版の確認 | GitHub Pages に版の情報（版番号、`protocol`、`formatVersion`、ファイルの一覧とハッシュ）を置き、アプリが起動時などに確かめる |
| ダウンロード | 新しい版があれば裏でダウンロードし、ハッシュを照合してからアプリの保存領域に置く |
| 切り替え | 次の起動時、またはソロかゲーム開始前で利用者が押したときに切り替える。ゲーム中は切り替えない（PWA の更新と同じ。4.5） |
| 予備 | 1つ前の版を残し、新しい版で起動できなければ戻す。最後の手段として同梱の版で起動する |
| オリジン | どの版も同じオリジン（`https://0.0.0.1` など）から配信する。オリジンが変わると localStorage と IndexedDB が引き継がれないため |
| ストアの規約 | ダウンロードした JS を WebView で実行することが、App Store と Google Play の規約で認められる範囲かを、アプリ化のときに確かめる |

**アプリ化のときに確かめること**

- WebView の中の WebRTC（DataChannel）: iOS の WKWebView は iOS 14.3 以降で対応。Android WebView と Windows の WebView2 は対応
- IndexedDB と localStorage: WebView ごとに別の保存領域になる（ブラウザ版のデータは引き継がない）
- アプリの中のページのオリジン（`https://0.0.0.1` や `app://0.0.0.1`）で、HTTPS が必須の機能（クリップボードなど）が使えるか
- 招待リンクからアプリを開く仕組み（Universal Links / App Links）: ドメインの直下に設定ファイル（`/.well-known/…`）を置く必要がある。独自ドメインなしなら、個人アカウントの `<アカウント>.github.io` リポジトリ（ユーザーサイト）に置く必要がある

### 4.9 効果音

ダイスがぶつかるたびに、衝突音を鳴らす（`src/adapters/sound/collisionSound.ts`）。音の調整パネル（README）で聴きながら決めた（2026-12-27）。ダイスどうしも、ダイスと床・壁も、同じ素材と式を使う。

- 強さ: `min(1, |衝突速度| / 60) ^ 2.8`（0〜1）。弱い・中くらいの衝突を目立たせないため、曲げてある
- 音量: 0〜1（強さに比例）
- 再生速度（音程）: 0.45〜1.8（強さに比例）。弱い衝突でも超低音にならない
- 左右の定位: ダイスが見える、画面の左右の位置（−1〜1）
- 同じダイスの音は、30ms より詰めて鳴らさない

衝突の速さは重力で変わるので、`simulateTrajectory` の重力を変えたら聴き直す。素材の扱いは [08 の Q-56](./08-open-questions.md)。
