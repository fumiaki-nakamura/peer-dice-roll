# 02. コンテキストマップ

アプリを責務ごとに「境界づけられたコンテキスト」に分け、互いの関係と、どの端末で何が動くかを整理する。
コンテキストごとにディレクトリやモジュールを分ける想定。

## コンテキスト一覧

| コンテキスト | 分類 | 責務 | 主なモデル |
|---|---|---|---|
| **ルーム進行**（Room Play） | コア | 入室・退出・手番・権限・ダイス設定。ロールしてよいかの判定 | `Room`, `Player`, `Turn`, `DiceSettings` |
| **出目決定**（Dice Outcome） | コア | 出目方式に従って出目の組を作る。バッグの状態を管理する | `OutcomeGenerator`, `OutcomeMethod`, `BagState` |
| **軌跡の準備と配信**（Trajectory Supply） | コア | 軌跡をバックグラウンドで作ってプールに貯め、ゲストに事前配信する。ロール時に軌跡を渡す | `TrajectoryPool`, `PooledTrajectory` |
| **物理シミュレーション**（Dice Physics） | 支援 | 演出シードとダイス数から物理演算し、軌跡を記録する。ホストの Web Worker で動く | `Trajectory`, `TrajectoryCodec` |
| **ロール履歴**（Roll History） | 支援 | ロール記録の追記・参照・リセット・集計 | `RollHistory`, `RollRecord`, `OutcomeStats` |
| **演出再生**（Dice Stage） | 支援 | 軌跡に面の回転を足して 3D で再生する。合計カード、衝突音、カメラ操作。再生済みの軌跡の保存と見直し | `TrajectoryCache`, `TrajectoryArchive`, `FaceRotation`, `SumCard` |
| **端末間接続**（Peer Link） | 汎用 | PeerJS による接続、招待、接続品質、メッセージとバイナリの送受信 | `Invitation`, `Link`, `LinkQuality`, `Envelope` |
| **端末設定**（Device Preferences） | 汎用 | プレイヤー ID・名前・効果音設定・表示の言語・描画の品質の保存 | `DevicePreferences` |

「コア」はこのアプリならではの価値がある部分で、テストを厚くする。「汎用」はどのアプリにもある仕組みで、ライブラリに任せてよい部分。
全端末で同じ転がり方を見せる「軌跡の準備と配信」は、見比べて楽しめるというこのアプリの特徴を支えるので、コアに入れた。

## コンテキストマップ

```plantuml
@startuml
skinparam rectangleRoundCorner 12
skinparam defaultTextAlignment center
left to right direction

rectangle "端末設定\n(Device Preferences)\n<<汎用>>" as PREF
rectangle "端末間接続\n(Peer Link)\n<<汎用>>" as LINK
rectangle "ルーム進行\n(Room Play)\n<<コア>>" as ROOM #FFF3C4
rectangle "出目決定\n(Dice Outcome)\n<<コア>>" as OUTCOME #FFF3C4
rectangle "軌跡の準備と配信\n(Trajectory Supply)\n<<コア>>" as SUPPLY #FFF3C4
rectangle "物理シミュレーション\n(Dice Physics)\n<<支援>>" as PHYS
rectangle "ロール履歴\n(Roll History)\n<<支援>>" as HIST
rectangle "演出再生\n(Dice Stage)\n<<支援>>" as STAGE

PREF --> ROOM : プレイヤー ID・名前を提供
LINK --> ROOM : コマンドを届ける / イベントを配る\n[腐敗防止層 + 公開言語]
LINK --> SUPPLY : 軌跡のバイナリを運ぶ\n[腐敗防止層 + 公開言語]
ROOM --> OUTCOME : 出目の組を要求\n[顧客 / 供給者]
ROOM --> SUPPLY : 軌跡を要求\n参加者の変化を通知\n[顧客 / 供給者]
ROOM --> HIST : ロール記録を追記\n[顧客 / 供給者]
SUPPLY --> PHYS : シミュレーションを依頼\n[顧客 / 供給者]
PHYS --> STAGE : 軌跡の形式\n[共有カーネル: Trajectory]
ROOM --> STAGE : DiceRolled イベント\n[順応者]
PREF --> STAGE : 効果音 ON/OFF
@enduml
```

### 関係の読み方

- **腐敗防止層 + 公開言語**（端末間接続 → ルーム進行・軌跡の準備と配信）: PeerJS の都合（DataConnection、ICE 状態など）を持ち込まない。端末間で交わすメッセージと軌跡のバイナリ形式は [07](./07-sync-and-architecture.md) と [09](./09-trajectory-distribution.md) で定義する形式（公開言語）に固定し、受け取った側の変換層でアプリのコマンド・イベント・軌跡に変える。
- **顧客 / 供給者**: 使う側（顧客）が、必要なインターフェースを決める。
  - ルーム進行 → 軌跡の準備と配信: ロールのときに軌跡を1つ受け取る。参加・退出・ダイス数の変更を知らせ、事前配信や補充のきっかけにする。
  - 軌跡の準備と配信 → 物理シミュレーション: 「演出シードとダイス数を渡すと、軌跡か失敗が返る」という関係だけに依存する。
- **共有カーネル**（物理シミュレーション ↔ 演出再生）: 軌跡（`Trajectory`）の形式とコーデックは両方で共有する。変えるときは両方を同時に直し、データ形式の版（`FormatVersion`）を上げる。
- **順応者**（ルーム進行 → 演出再生）: 演出は `DiceRolled` イベントの形にそのまま従う。演出の都合でドメインのイベントを変えない。

## 端末ごとの配置

ホスト権威（README の方針1）なので、ホストとゲストで動くものが違う。物理シミュレーションは**ホストだけ**で動き、ゲストは受け取った軌跡を再生するだけ。

```plantuml
@startuml
skinparam componentStyle rectangle

node "ホスト端末" as HOST {
  component "ルーム進行\n(権威)" as H_ROOM
  component "出目決定" as H_OUT
  component "軌跡の準備と配信\n(プール・配信管理)" as H_SUPPLY
  component "ロール履歴\n(権威)" as H_HIST
  component "演出再生" as H_STAGE
  component "端末間接続\n(待ち受け)" as H_LINK
  node "Web Worker" as H_WORKER {
    component "物理シミュレーション" as H_PHYS
  }
  database "軌跡キャッシュ" as H_CACHE
  database "localStorage\n(スナップショット\n端末設定)" as H_DB
}

node "ゲスト端末 × 最大9台" as GUEST {
  component "ルーム進行\n(読み取り用の複製)" as G_ROOM
  component "軌跡の受信" as G_RECV
  component "ロール履歴\n(複製)" as G_HIST
  component "演出再生" as G_STAGE
  component "端末間接続\n(接続)" as G_LINK
  database "軌跡キャッシュ" as G_CACHE
  database "localStorage\n(端末設定\n最後のホスト)" as G_DB
}

cloud "PeerJS シグナリング\n+ STUN" as SIG

H_ROOM --> H_OUT
H_ROOM --> H_SUPPLY
H_ROOM --> H_HIST
H_ROOM --> H_STAGE
H_ROOM --> H_DB
H_SUPPLY --> H_PHYS
H_SUPPLY --> H_CACHE
H_STAGE --> H_CACHE
H_LINK <--> H_ROOM
H_LINK <--> H_SUPPLY

G_LINK <--> G_ROOM
G_LINK --> G_RECV
G_RECV --> G_CACHE
G_STAGE --> G_CACHE
G_ROOM --> G_HIST
G_ROOM --> G_STAGE
G_ROOM --> G_DB

H_LINK <..> SIG : 接続確立のみ
G_LINK <..> SIG : 接続確立のみ
H_LINK <-[bold]-> G_LINK : WebRTC DataChannel\nゲスト→ホスト: コマンド / 受信確認\nホスト→ゲスト: イベント / スナップショット / 軌跡
@enduml
```

- **出目決定・軌跡プール・物理シミュレーションはホストにしかない**。ゲストは出目も軌跡も作れないので、不正や食い違いが起きない。
- 物理シミュレーションはホストの **Web Worker の中だけ**で動く。ホストの演出再生も、Worker の出力を直接使わず、ゲストと同じく軌跡キャッシュから読む（図の `H_STAGE --> H_CACHE`）。詳細は [09 の「実装上の原則」](./09-trajectory-distribution.md)。
- ゲストのルーム進行は、ホストから受け取ったイベントを当てはめるだけの**読み取り用の複製**。ゲスト側では判定をしない（UI のボタンの有効・無効を決めるための参考には使う）。
- ゲストの「軌跡の受信」は、届いた軌跡をデコードしてキャッシュに入れ、受信確認を返すだけ。
- ソロのときは、ホスト端末の構成から通信だけ外したもの（端末内の送受信に差し替える）。軌跡プールは「事前計算」として働く。
