# 06. 主要シナリオ（シーケンス図）

メッセージ名は [07](./07-sync-and-architecture.md) の定義に合わせている。
軌跡の作成と事前配信の流れは [09](./09-trajectory-distribution.md) にある。

## 1. ルームを開いて参加する（UC-03, UC-04, UC-05, UC-26）

```plantuml
@startuml
autonumber
actor "ホスト利用者" as HU
participant "ホスト端末" as H
participant "PeerJS\nシグナリング" as SIG
participant "ゲスト端末" as G
actor "ゲスト利用者" as GU

HU -> H : ルームを開く
H -> H : Room を作る\n（ホストをプレイヤーとして入室）
H -> H : 軌跡の準備を開始\n（Worker でシミュレーションし、プールに貯め始める）
H -> SIG : Peer 登録（固定 ID）
SIG --> H : open
H -> H : 招待 = { hostAddress, inviteToken }\nQR とリンクを作る
H --> HU : QR / リンクを表示

HU -> GU : QR を見せる / リンクを送る
GU -> G : QR を読む / リンクを開く
G -> G : 招待を検証\nDevicePreferences から deviceId・名前を読む
G -> SIG : Peer 登録
G -> H : DataChannel 接続（metadata: inviteToken）
H -> H : トークンと満員チェック
G -> H : Hello { protocolVersion, formatVersion, deviceId, name }
H -> H : Room.join(deviceId, name)\n（主プレイヤーを作る）\nversion++
H -> G : Welcome { roomSnapshot, historySnapshot, hostSessionId }
H -> G : Event { DeviceJoined, version } ※ 他のゲストにも
G --> GU : プレイヤー一覧・履歴を表示

== 後から接続した端末への軌跡の配信（バックグラウンド） ==
loop プール内の各軌跡（現在のダイス数）
  H -> G : TrajectoryOffer { header, frames, collisions }（バイナリ）
  G -> G : デコードして軌跡キャッシュに保存
  G --> H : TrajectoryAck { trajectoryId }
  H -> H : TrajectoryPool.markDelivered
end
@enduml
```

- ゲーム中に知らない端末（`deviceId` がルームにない）が来たら、`Rejected { GAME_IN_PROGRESS }` を返して切断する（R-21）。新しい参加はゲーム開始前だけ。招待に期限はないので、ゲストの画面には「ゲーム中のため接続失敗」と表示し、ゲームが終わってから再試行してもらう（[Q-25](./08-open-questions.md)）。
- 招待トークンが違う、満員、プロトコルの版が違う、データ形式の版が違う場合は `Rejected { reason }` を返して切断する。版が違うときは、ゲストに再読み込みを促す。
- `Hello` の `deviceId` がすでにルームにいる場合は、`DeviceRejoined`（復帰）として扱い、その端末のプレイヤー（複製を含む）をそのまま戻す（R-2）。
- 後から接続した端末への配信は、新しい軌跡の配信より優先する。

## 2. ゲストがダイスを振る（UC-07, UC-09）

```plantuml
@startuml
autonumber
actor "ゲスト利用者" as GU
participant "ゲスト端末" as G
participant "ホスト端末\n(RollService)" as H
participant "ホスト端末\n(TrajectoryPool)" as P
participant "他のゲスト端末" as O

GU -> G : 「ダイスを振る」
G -> G : ロール状態: 待機 → 要求中\n（ボタンを無効化）
G -> H : Command RequestRoll { requestId, playerId }
H -> H : Room.assertCanRoll(actor, playerId)\n（その端末のプレイヤーか、振ってよいか）
alt 振れる
  H -> H : OutcomeGenerator.next(diceCount)
  H -> P : take(diceCount, onlineDevices)
  P --> H : PooledTrajectory\n（オンラインの全員に配信済みのもの）
  H -> H : RollHistory.append(record)\nRoom.markRolled(playerId)\nversion++
  H -> G : Event { DiceRolled(outcome, trajectoryRef), version }
  H -> O : Event { DiceRolled(...), version }
  H -> H : 20ms（VITE_ROLL_START_DELAY_MS）待ってから\n自端末でも再生を開始\n（ゲストと同じく軌跡キャッシュから読む）
  par 各端末で並行
    G -> G : 軌跡キャッシュから trajectoryId を探す\n→ 面の回転を足して再生 → 確定\n→ 軌跡を IndexedDB に移す（キー: rollId）
  else
    O -> O : 同上
  end
  G --> GU : 出目と合計を表示
  H -> P : 補充を再開（バックグラウンド）
else 振れない（手番でない・準備中 など）
  H -> G : Reply { requestId, Rejected: NOT_YOUR_TURN }
  G -> G : ロール状態: 要求中 → 待機
  G --> GU : 「あなたの手番ではありません」
end
@enduml
```

- `playerId` は、順番制なら手番プレイヤー、フリーなら端末で選んだプレイヤー（[04 の 3.1](./04-state-machines.md)）。
- ホスト自身が振る場合は、`RequestRoll` の送信が端末内の呼び出しになるだけで、流れは同じ。
- ソロの場合はホスト自身が振る場合と同じで、配る相手がいない。プールは「軌跡の事前計算」として働き、すぐに再生が始まる。
- 全端末が軌跡を持っているので、各端末の再生はほぼ同時に始まる。ホストは片道の遅延の見込み（`VITE_ROLL_START_DELAY_MS`、既定 20ms）だけ待ってから再生を始め、ゲストは受け取ったらすぐに始める（[09 の 5](./09-trajectory-distribution.md)、[Q-39](./08-open-questions.md)）。
- 準備中（オンラインの全端末が受け取り済みの軌跡がない）の間は、各端末のボタンが準備中の表示になり押せない。行き違いで要求が届いたら、ホストは `NOT_READY` で拒否する（[09 の 4](./09-trajectory-distribution.md)）。
- `DiceRolled` を送る時点で全端末が軌跡を持っているので、ロール時に軌跡を送ることはない。

## 3. ゲストの切断と再接続（UC-23）

```plantuml
@startuml
autonumber
participant "ゲスト端末" as G
participant "ホスト端末" as H
participant "他のゲスト端末" as O

== 切断 ==
G -[#red]>x H : 回線断（ICE disconnected）
H -> H : 一定時間 ping 応答なし\nRoom.changePresence(Offline)\nversion++
H -> H : そのゲストへの軌跡の配信を止める
H -> O : Event { PresenceChanged(Offline) }
G -> G : 端末モード: 参加済み → ホスト接続待ち\n（「ホスト接続中...」のモーダル）

== 再接続 ==
loop 1s, 2s, 4s, 8s、以後10秒ごと（回数の上限なし）
  G -> H : DataChannel 接続
end
G -> H : Hello { deviceId, formatVersion, lastVersion,\n  historyCursor { sequenceNo, chainHash }, cachedTrajectories }
H -> H : 既存の端末と判定\nchangePresence(deviceId, Online)\n（その端末のプレイヤー全員が戻る）\nversion++
alt 同じ通し番号の chainHash がホストと一致
  H -> G : Welcome { roomSnapshot, 履歴の差分, hostSessionId, hashes }
else 一致しない / 古すぎる
  H -> G : Welcome { roomSnapshot, 全履歴, hostSessionId, hashes }
end
H -> O : Event { PresenceChanged(Online) }
G -> G : 端末モード: ホスト接続待ち → 参加済み\nモーダルを自動で消す\n（取りこぼした DiceRolled の演出は再生しない）
H -> G : cachedTrajectories に含まれないプールの軌跡を送る\n（シーケンス1の後半と同じ）
@enduml
```

- ゲーム中でも、ルームにいる端末（強制退室されていない端末）なら復帰できる。オフラインの間に強制退室されていたら、`deviceId` がルームにないので `GAME_IN_PROGRESS` で拒否され、ソロに戻る。
- ページを再読み込みせずに再接続した場合は、軌跡キャッシュが残っている。`Hello` で手元にある軌跡 ID の一覧（`cachedTrajectories`）を送り、足りない分だけ受け取る。
- 再読み込みした場合はキャッシュが空なので、初めて参加したときと同じく全部受け取る。

## 4. ホストのリロード

旧実装では、ホストの Peer を作り直すと ID が変わり、全員が切れていた。
**ホストの Peer ID を固定**し、ルームの状態を localStorage に保存しておけば、リロードしても続きから再開できる（[Q-07](./08-open-questions.md) の決定）。ホストが戻るまで、ゲストは「ホスト接続中...」のモーダルを出して待つ（[04 の 1.1](./04-state-machines.md)）。

```plantuml
@startuml
autonumber
participant "ホスト端末" as H
database "localStorage" as DB
participant "PeerJS\nシグナリング" as SIG
participant "ゲスト端末" as G

H -> DB : 状態が変わるたびに保存\n（Room〔ゲームの段階を含む〕・履歴・出目生成器・hostPeerId・inviteToken）
... ホストがリロード ...
G -> G : 接続断 → ホスト接続待ち（モーダル）
H -> DB : 保存した状態を読む
H -> H : 新しい hostSessionId を作る\n軌跡プールは空から作り直す
H -> SIG : 同じ hostPeerId で Peer 登録
alt ID を取得できた
  SIG --> H : open
  G -> H : 再接続 + Hello { deviceId, lastVersion, historyCursor, cachedTrajectories }
  H -> G : Welcome { roomSnapshot, 履歴の差分（一致しなければ全履歴）, 新しい hostSessionId }
  G -> G : hostSessionId が変わったので\n古い軌跡キャッシュを捨てる\nモーダルを自動で消す
  H -> G : 新しく作った軌跡を配信
else ID がまだ使用中（unavailable-id）
  H -> H : 少し待って再試行
end
@enduml
```

- PeerJS サーバ側に古い登録がしばらく残ると、同じ ID をすぐには取れないことがある。3秒ごとに、最大60秒やり直す（閉じずに切れた登録は、生存確認が途絶えてから約60秒で消える見込み。値は要検証）。それでも取れなければ「接続失敗」にする。待っている間は「接続しています…」と出す。
- 招待トークンも保存しておけば、配った QR・リンクはそのまま使える。
- 軌跡プールは保存しない（[Q-36](./08-open-questions.md)）。作り直して全員に1件ずつ配り終えるまでは準備中になる（数秒の見込み）。

## 5. 1台複数人: プレイヤーを複製して、フリーで振る（UC-28, UC-30, UC-07）

ゲスト端末の例。ホスト端末でも、コマンドの送信が端末内の呼び出しになるだけで同じ流れ。

```plantuml
@startuml
autonumber
actor "ゲスト端末の利用者たち" as GU
participant "ゲスト端末" as G
participant "ホスト端末" as H
participant "他の端末" as O

== 複製 ==
GU -> G : 「プレイヤーを追加」
G -> H : Command AddPlayer { requestId }
H -> H : Room.addPlayer(actor)\n名前 = 主プレイヤーの名前 + "(2)"\n手番順の最後に入れる\nversion++
H -> G : Reply { accepted }
H -> G : Event { PlayerAdded, version }
H -> O : Event { PlayerAdded, version }
opt 名前を変える
  GU -> G : 改名
  G -> H : Command Rename { playerId, name }
  H -> G : Event { PlayerRenamed }
  H -> O : Event { PlayerRenamed }
end

== フリーで振る（端末に2人以上） ==
G -> G : ロールするプレイヤー: 未選択\n（「ダイスを振る」は押せない）
GU -> G : 「たろう(2)」を選ぶ
G -> G : 未選択 → 選択済み\n「たろう(2) として振る」と表示
GU -> G : 「ダイスを振る」
G -> H : Command RequestRoll { requestId, playerId: たろう(2) }
H -> H : そのプレイヤーがこの端末のものか確かめる（R-13）\n以降はシナリオ2と同じ
H -> G : Event { DiceRolled(playerId: たろう(2), ...) }
H -> O : Event { DiceRolled(...) }
G -> G : 選択済み → 未選択\n（次も選び直す。Q-46）
@enduml
```

- 順番制のときは選ばない。手番プレイヤーがこの端末のプレイヤーなら、そのプレイヤーとして振る。
- 複製したプレイヤーを外す（`RemovePlayer`）ときも、同じくコマンドを送り、`PlayerRemoved` が全員に届く。手番を持っていたら次のプレイヤーに移る（R-6）。

## 6. 食い違いを見つけて全量を読み込み直す（異常系）

普段はイベント（差分）だけをやりとりする。ゲストの計算したハッシュがホストと違ったときだけ、全量を読み込み直す（[07 の 1.1](./07-sync-and-architecture.md)）。

```plantuml
@startuml
autonumber
participant "ゲスト端末" as G
participant "ホスト端末" as H

== 通常 ==
H -> G : Event { version: 41, DiceRolled, hashes }
G -> G : 複製に反映し、ハッシュを計算\n→ 一致

== 取りこぼし ==
H -[#red]>x G : Event { version: 42 }（届かなかった）
H -> G : Event { version: 43, ... }
G -> G : version が飛んでいる
G -> H : Command RequestCatchUp { sinceVersion: 41 }
H -> G : CatchUp { version 42, 43 のイベント }
G -> G : 反映 → ハッシュが一致

== 食い違い ==
H -> G : Event { version: 44, ..., hashes }
G -> G : 反映後のハッシュが一致しない
G -> H : Command RequestFullResync { reason: HASH_MISMATCH, 手元のハッシュ }
H -> G : FullResync { roomSnapshot, 全履歴, hashes }
G -> G : 複製を丸ごと置き換え\n→ ハッシュを計算し直して一致を確かめる
@enduml
```

- ping にもハッシュを付けるので、イベントが来ない間にずれていても、10秒以内に見つかる。
- 全量の再読込でも一致しなければ、何度も繰り返さず、ホストの状態を正として受け入れ、診断のログを出す。接続し直しても同じ状態を受け取り直すだけなので、接続し直さない（一致しないのは計算の不具合で、繰り返すと止まらなくなるため）。
- 全量の再読込には軌跡のバイナリを含めない。演出は再生しない（取りこぼした `DiceRolled` と同じ扱い）。

## 7. ゲストのリロード（ホストがいない間も含む）

ゲストは、ルームの複製と端末の状態を localStorage に保存しておき、リロードしても直前の状態から再開する（[04 の 1.2](./04-state-machines.md)）。

```plantuml
@startuml
autonumber
participant "ゲスト端末" as G
database "localStorage" as DB
participant "ホスト端末" as H

G -> DB : 状態が変わるたびに保存\n（招待・ルームの複製・履歴の複製・version・hashes・端末の状態）
... ゲストがリロード（ホストがいない間でも同じ） ...
G -> DB : 保存した状態を読む
G -> G : 保存した複製を画面に出す\n端末モード: ホスト接続待ち\n（1秒以内につながらなければモーダルを出す）
loop 1s, 2s, 4s, 8s、以後10秒ごと（ホストが戻るまで）
  G -> H : DataChannel 接続
end
G -> H : Hello { deviceId, lastVersion, historyCursor }\n（軌跡キャッシュは空なので cachedTrajectories はなし）
alt ルームにいる端末
  H -> G : Welcome { roomSnapshot, 履歴の差分（一致しなければ全履歴）, hostSessionId, hashes }
  G -> G : 複製を更新して保存\nモーダルを自動で消す
  H -> G : プールの軌跡を送る
else 強制退室されていた / 招待が無効
  H -> G : Rejected { GAME_IN_PROGRESS | INVALID_TOKEN }
  G -> DB : ゲストとしての保存を消す
  G -> G : 理由を表示してソロに戻る
end
@enduml
```

- 待っている間に利用者が「退出」を押したら、ゲストとしての保存を消してソロに戻る。ホストには何も送らない（送れない）。
