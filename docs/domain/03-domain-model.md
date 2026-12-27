# 03. ドメインモデル

コアの「ルーム進行」「出目決定」「軌跡の準備と配信」と、支援の「ロール履歴」のモデル。
物理シミュレーション・演出再生・通信はドメインの外に置く（[02](./02-context-map.md)）。
軌跡の準備と配信のドメインモデルが扱うのは、軌跡の**メタ情報**（ID・ダイス数・自然な出目・配信先）だけ。軌跡のバイナリ本体は、アダプタの軌跡キャッシュが持つ。再生が終わった軌跡は、アダプタの軌跡保存庫（IndexedDB）に移す（[09 の 6](./09-trajectory-distribution.md)）。

## 全体図

```plantuml
@startuml
hide empty members
skinparam classAttributeIconSize 0
skinparam class {
  BackgroundColor<<AggregateRoot>> #FFF3C4
  BackgroundColor<<Entity>> #FFFFFF
  BackgroundColor<<ValueObject>> #E8F4FF
  BackgroundColor<<DomainService>> #E9F7E9
}

package "ルーム進行 (Room Play)" {
  class Room <<AggregateRoot>> {
    roomId: RoomId
    hostDeviceId: DeviceId
    devices: RoomDevice[]
    players: Player[]  // 並び順 = 手番順
    phase: RoomPhase
    turn: Turn
    diceSettings: DiceSettings
    historyVisibility: HistoryVisibility
    outcomeMethodKind: OutcomeMethodKind  // 種類だけ。パラメータとバッグの中身は OutcomeGenerator
    version: StateVersion
    --
    startGame(actor): void
    endGame(actor): void
    join(deviceId, name): Player
    addPlayer(actor): Player
    removePlayer(actor, playerId): void
    rename(actor, playerId, name): void
    leave(deviceId): void
    kick(actor, target): void
    changePresence(deviceId, presence): void
    reorder(actor, order): void
    assertCanRoll(actor, playerId, onBehalfOf?): void
    markRolled(playerId): void
    endTurn(actor, playerId): void
    skipTurn(actor): void
    requestReroll(actor): void
    grantExtraRoll(actor): void
    revertTurn(actor): void
    changeDiceSettings(actor, settings): void
    changeHistoryVisibility(actor, visibility): void
    changeOutcomeMethod(actor, kind): void
  }

  class RoomDevice <<Entity>> {
    deviceId: DeviceId
    presence: Presence
  }

  class Player <<Entity>> {
    playerId: PlayerId
    deviceId: DeviceId
    name: PlayerName
    isPrimary: boolean
    joinedAt: Instant
  }

  class Turn <<ValueObject>> {
    currentPlayerId: PlayerId | null
    round: number
    lastRollId: RollId | null  // この手番の最後のロール
    pendingRoll: PendingRoll | null  // ホストが指示した、もう1回のロール
    previous: PreviousTurn | null  // 手番を戻すため
  }

  enum PendingRoll {
    Reroll  // 取り消して振り直す
    ExtraRoll  // 追加で振る
  }

  class PreviousTurn <<ValueObject>> {
    playerId: PlayerId
    round: number
    lastRollId: RollId | null
  }

  class DiceSettings <<ValueObject>> {
    diceCount: DiceCount
    turnRule: TurnRule
  }

  enum Presence {
    Online
    Offline
  }

  enum RoomPhase {
    Lobby  // ゲーム開始前
    Playing  // ゲーム中
  }

  enum TurnRule {
    Ordered
    Free
  }

  enum HistoryVisibility {
    Always  // いつでも見られる（既定）
    AfterGame  // ゲームを終えるまで、ホストも含めて誰も見られない
  }
}

package "出目決定 (Dice Outcome)" {
  class OutcomeGenerator <<AggregateRoot>> {
    method: OutcomeMethod
    bag: BagState | null
    --
    next(diceCount): DiceOutcome
    reconfigure(method): void
  }

  interface OutcomeMethod <<ValueObject>> {
    kind: "uniform" | "bag" | "hybrid"
  }

  class UniformMethod <<ValueObject>>
  class BagMethod <<ValueObject>> {
    setCount: 1..100
    refillThreshold: number
    refillSetCount: number
  }
  class HybridMethod <<ValueObject>> {
    bagPercent: 0..100
    setCount: 1..100
    refillThreshold: number
    refillSetCount: number
  }

  class BagState <<Entity>> {
    diceCount: DiceCount
    remaining: DiceOutcome[]
    --
    draw(rng): DiceOutcome
    refill(setCount, rng): void
  }

  interface RandomSource {
    next(): number  // [0, 1)
  }
}

package "軌跡の準備と配信 (Trajectory Supply)" {
  class TrajectoryPool <<AggregateRoot>> {
    hostSessionId: HostSessionId
    formatVersion: FormatVersion
    capacity: number  // 既定3（VITE_TRAJECTORY_POOL_SIZE）
    diceCount: DiceCount  // 補充する対象。現在のダイス数だけ
    pooled: PooledTrajectory[]
    nextTrajectoryId: number
    --
    needsMore(diceCount): boolean
    add(diceCount, naturalFaces, frameCount, seed): PooledTrajectory
    markDelivered(trajectoryId, deviceId): void
    undeliveredFor(deviceId, diceCount): PooledTrajectory[]
    forgetDevice(deviceId): void
    isReady(diceCount, onlineDevices): boolean
    take(diceCount, onlineDevices): PooledTrajectory | null
  }

  class PooledTrajectory <<Entity>> {
    trajectoryId: TrajectoryId
    diceCount: DiceCount
    naturalFaces: DieFace[]
    frameCount: number
    seed: AnimationSeed
    createdAt: Instant
    deliveredTo: DeviceId[]
  }

  class TrajectoryRef <<ValueObject>> {
    hostSessionId: HostSessionId
    trajectoryId: TrajectoryId
  }
}

package "ロール履歴 (Roll History)" {
  class RollHistory <<AggregateRoot>> {
    records: RollRecord[]
    nextSequenceNo: number
    baseHash: StateHash  // 残っている最も古い記録の直前の連鎖ハッシュ
    headHash(): StateHash
    --
    append(record): void
    reset(actor): void
    stats(diceCount): OutcomeStats
  }

  class RollRecord <<Entity>> {
    rollId: RollId
    sequenceNo: number
    rolledAt: Instant
    playerId: PlayerId
    playerName: PlayerName  // 振った時点の名前
    rolledBy: PlayerId
    rolledByName: PlayerName  // 振った時点の名前
    round: number | null  // フリーでは null
    replaces: RollId | null  // 取り消して振り直したなら、置き換えた記録
    outcome: DiceOutcome
    methodKind: string
    trajectory: TrajectoryRef
    chainHash: StateHash
  }

  class OutcomeStats <<ValueObject>> {
    diceCount: DiceCount
    totalRolls: number
    countBySum: Map<number, number>
    countByFace: Map<DieFace, number>  // 全ダイスの目を数える
    expectedBySum: Map<number, number>  // 平均で出る回数
    expectedByFace: Map<DieFace, number>
  }
}

package "共有の値オブジェクト (Shared Kernel)" {
  class DeviceId <<ValueObject>>
  class PlayerId <<ValueObject>>
  class PlayerName <<ValueObject>>
  class DiceCount <<ValueObject>> {
    value: 1..10
  }
  class DieFace <<ValueObject>> {
    value: 1..6
  }
  class DiceOutcome <<ValueObject>> {
    faces: DieFace[]
    sum(): number
  }
  class AnimationSeed <<ValueObject>> {
    value: uint32
  }
  class TrajectoryId <<ValueObject>>
  class HostSessionId <<ValueObject>>
  class FormatVersion <<ValueObject>>
  class StateVersion <<ValueObject>>
  class StateHash <<ValueObject>> {
    value: uint64
  }
}

class RollService <<DomainService>> {
  roll(actor, playerId, onBehalfOf?): RollRecord
}

Room "1" *-- "1..10" RoomDevice
Room "1" *-- "0..10" Player
Room --> RoomPhase
Room *-- Turn
Turn *-- "0..1" PreviousTurn
Turn --> PendingRoll
Room *-- DiceSettings
RoomDevice "1" -- "1..*" Player : 操作する
RoomDevice --> Presence
DiceSettings --> TurnRule
Room --> HistoryVisibility

OutcomeGenerator *-- OutcomeMethod
OutcomeGenerator *-- "0..1" BagState
OutcomeGenerator ..> RandomSource
OutcomeMethod <|.. UniformMethod
OutcomeMethod <|.. BagMethod
OutcomeMethod <|.. HybridMethod

TrajectoryPool "1" *-- "0..*" PooledTrajectory

RollHistory "1" *-- "0..*" RollRecord
RollHistory ..> OutcomeStats
RollRecord --> DiceOutcome
RollRecord --> TrajectoryRef
DiceOutcome "1" *-- "1..10" DieFace

RollService ..> Room : 1. assertCanRoll\n5. markRolled
RollService ..> OutcomeGenerator : 2. next
RollService ..> TrajectoryPool : 3. take（準備中なら拒否）
RollService ..> RollHistory : 4. append
@enduml
```

## 集約の分け方

| 集約 | 置き場所 | 分けた理由 |
|---|---|---|
| `Room` | ホスト（ゲストには複製） | 入室・手番・権限は互いに整合が必要なので、1つにまとめる |
| `OutcomeGenerator` | **ホストのみ** | バッグの中身をゲストに見せると次の出目が分かってしまう。秘密の状態なので Room から切り離す |
| `TrajectoryPool` | **ホストのみ** | 軌跡の作成と配信は非同期に続き、Room の状態（手番など）とは別の速さで変わる。Room と一緒にすると、配信のたびに Room の `version` が上がってしまう |
| `RollHistory` | ホスト（ゲストには複製） | 件数が増えるので、Room のスナップショットと分けて送れるようにする。追記だけという性質も違う |

複数の集約をまたぐ「ロールする」操作は、ドメインサービス `RollService` がまとめる。
集約は1つのトランザクションで1つだけ変えるのが原則だが、すべてホスト端末のメモリ上の操作なので、`RollService` の中で順に変えれば十分と考える。

軌跡の作成と配信の進行（シミュレーションを依頼する → プールに入れる → ゲストに送る → 受信確認を記録する）は、アプリケーション層の `HostTrajectorySupplyService` が担う（[07](./07-sync-and-architecture.md)）。
オンラインの全端末に配信済みの軌跡がないとき（`isReady` が `false`）は「準備中」で、ロールを受け付けない（T-9）。準備中かどうかが変わったら、このサービスが全員に知らせる。

## 端末とプレイヤー（1台複数人）

1台の端末を複数人で回して使えるように、**端末（`RoomDevice`）とプレイヤー（`Player`）を分ける**（[Q-01](./08-open-questions.md) の決定）。ホストにもゲストにも同じ仕組みを入れる。

- 端末がルームに入ると、端末設定の名前で**主プレイヤー**（`isPrimary`）が1人できる
- 端末はプレイヤーを**複製**して増やせる。名前は主プレイヤーの名前の末尾に `(2)`, `(3)`, … を付けたもの（R-14）
- 操作の主体（`actor`）は端末。端末は自分のプレイヤーだけを操作できる（R-13）。ホストの管理者操作は例外
- 在室状態は端末が持つ。端末が切れたら、その端末のプレイヤー全員がオフラインになる
- 軌跡の配信先（`deliveredTo`）も端末単位で数える。軌跡を受け取るのは端末なので、同じ端末のプレイヤーが何人いても1回送ればよい

### ホストだけに入れる場合との比較

ホストだけに入れても、ゲストにも入れても、作業の大部分は同じだった。そのため両方に入れる。

| 作業 | ホストだけ | ホストとゲスト |
|---|---|---|
| ドメイン: 端末とプレイヤーを分ける、所有の判定、複製の名前付け | 必要 | 必要（同じ） |
| 在室状態・軌跡の配信先を端末単位にする | 必要。ホストの複製プレイヤーが受信確認を返さないので、プレイヤー単位のままでは配信が終わらない | 必要（同じ） |
| UI: プレイヤーの追加・削除・改名、ロールするプレイヤーの選択 | 必要 | 必要（同じ部品を使う） |
| メッセージ: `AddPlayer`・`RemovePlayer` コマンド、`Rename`・`RequestRoll`・`EndTurn` に `playerId` を足す | 不要 | **追加分**（コマンド2つと項目1つ） |
| 再接続: 端末の全プレイヤーを復帰させる | 不要 | **追加分**。ただし `deviceId` でプレイヤーを絞り込むだけ |
| テスト | ― | **追加分**: ゲストの複製・選択・再接続の結合テスト |

ホストだけに入れる場合は、「ホストが操作するプレイヤー」という印をプレイヤーに付ける近道もある。
ただし、ホストかどうかの分岐が所有の判定・在室状態・配信先に散らばり、あとでゲストに広げるときに作り直しになる。

## 不変条件（業務ルール）

### Room

| # | ルール | 違反時の扱い |
|---|---|---|
| R-1 | 端末は最大10台（ホスト＋ゲスト9台）。プレイヤーは複製も含めて最大10人（[Q-20](./08-open-questions.md)。性能の試算は [09](./09-trajectory-distribution.md)） | 入室・複製を拒否（`ROOM_FULL`） |
| R-2 | `deviceId` と `playerId` はルーム内で一意。同じ `deviceId` が再入室したら、新しい端末ではなく既存の端末の復帰として扱い、その端末のプレイヤー全員を戻す | ― |
| R-3 | プレイヤー名は空にできない。表示幅の上限がある（旧実装は128px） | 入室・改名を拒否 |
| R-4 | ホスト端末は常にルームにいる。強制退室できない | 拒否 |
| R-5 | 手番プレイヤーは、ゲーム中・順番制でプレイヤーがいれば必ずその中の1人、それ以外は `null` | ― |
| R-6 | 手番プレイヤーが退出・強制退室・削除されたら、手番は次のプレイヤーに移る | 自動で処理 |
| R-7 | 順番制では、ロールできるのは手番プレイヤーだけ。ホストは代理ロールとして例外的に振れる。フリーでは、どのプレイヤーでもいつでも振れる | 拒否（`NOT_YOUR_TURN`） |
| R-8 | 順番制では、1手番に振れるのは1回だけ。例外はホストが振り直しか追加ロールを指示したとき（R-17, R-19）。フリーには回数の制限がない | 拒否（`ALREADY_ROLLED`） |
| R-9 | 順番制では、手番を終えられるのは手番プレイヤーだけ（自動では進まない）。スキップはホストだけ。フリーには手番がないので、どちらもできない | 拒否 |
| R-10 | ダイス設定（進行ルールを含む）・出目方式・履歴の公開・手番順の変更、強制退室はホストだけ。設定はゲーム中に変えられない（R-25） | 拒否（`FORBIDDEN`） |
| R-11 | 状態が変わるたびに `version` を1増やす | ― |
| R-12 | 各端末には主プレイヤーがちょうど1人いる。主プレイヤーだけを外すことはできない（外すときは端末ごと退出する） | 拒否（`FORBIDDEN`） |
| R-13 | 端末が操作できるのは、自分のプレイヤーだけ（改名・ロール・手番を終える・削除）。ホストの代理ロールと強制退室だけは例外 | 拒否（`NOT_YOUR_PLAYER`） |
| R-14 | 複製したプレイヤーの名前は「主プレイヤーの名前 + `(n)`」。n は、その端末のプレイヤー名と重ならない2以上の最小の整数。表示幅に収まらなければ、主プレイヤーの名前の側を切り詰める。複製した後は自由に改名できる。主プレイヤーを改名しても、複製の名前は変わらない | ― |
| R-15 | 複製したプレイヤーは、手番順の最後に入る | ― |
| R-16 | ソロで、ゲーム中に進行ルールを順番制に切り替えたら、手番は手番順の先頭のプレイヤーから始める。フリーに切り替えたら手番をなくす（ソロ以外はゲーム中に切り替えられない。R-25） | ― |
| R-17 | **取り消して振り直す**（`Reroll`）: 順番制で、手番プレイヤーが振った後、手番を終える前なら、ホストは直前の結果を取り消して振り直させられる。間違えて振ったときに使う。手番プレイヤーはもう1回振れる（ホストの代理ロールでもよい）。新しい記録は前の記録を置き換える（`replaces`）。振り直すまで手番を終えられない | 拒否（`FORBIDDEN` / 手番を終えるときは `REROLL_REQUIRED`） |
| R-18 | **手番を戻す**: 順番制で、手番プレイヤーが手番を終えた後なら、ホストは手番を直前のプレイヤーに戻せる。戻した手番は、終える直前の状態（振り済みか、どのロールが有効か、ラウンド）に戻る。戻せるのは1つ前までで、新しい手番プレイヤーがまだ振っていない間だけ。スキップした手番も戻せる | 拒否（`FORBIDDEN`） |
| R-19 | **追加で振る**（`ExtraRoll`）: 順番制で、手番プレイヤーが振った後、手番を終える前なら、ホストはもう1回振らせられる。ゲームのルールで追加のロールがあるときに使う。新しい記録は通常の記録として追加し、前の記録もそのまま有効。追加ロールは権利なので、振らずに手番を終えてもよい。振った後に、また指示することもできる | 拒否（`FORBIDDEN`） |
| R-20 | **顔ぶれはゲーム開始前にだけ変えられる**: 入室・退出・プレイヤーの複製と削除は、ゲーム開始前（`Lobby`）にだけできる。ゲームの開始と終了はホストだけ。ホスト接続待ちのモーダルの「退出」は、ゲストが自分の端末だけでソロに戻る操作で、ルームの状態は変えないので、このルールの対象外（ホストから見るとオフラインのまま） | 拒否（`GAME_IN_PROGRESS` / `FORBIDDEN`） |
| R-21 | **ゲーム中に入れるのは復帰だけ**: ゲーム中（`Playing`）にルームへ入れるのは、ルームにいる端末（ゲーム開始時からいて、強制退室されていない端末）がオフラインから戻る場合だけ。知らない `deviceId` は拒否する。強制退室された端末はルームから消えているので、同じく拒否される | 拒否（`GAME_IN_PROGRESS`） |
| R-22 | ゲーム中は、オフラインの端末を時間で自動的に外さない。外すのはホストの強制退室だけ（ゲーム開始前は保持時間を過ぎたら外す） | ― |
| R-23 | ゲームを開始したら、手番は手番順の先頭のプレイヤーから、ラウンド1で始める。ゲームを終えたら手番をなくし、ゲーム開始前に戻る。履歴は自動では消さない | ― |
| R-24 | ダイスを振れるのはゲーム中だけ。ソロはゲーム開始前を飛ばして、開いた時点でゲーム中にする（[Q-51](./08-open-questions.md)）。ソロの進行ルールの既定はフリーにし、開いてすぐ、手番を終えずに何度でも振れるようにする（ルームの既定は順番制のまま。[Q-59](./08-open-questions.md)） | 拒否（`GAME_NOT_STARTED`） |
| R-25 | **ゲーム中は設定を変えない**: ゲームを開始したら、終えるまでルームの設定（ダイス数・出目方式・進行ルール・履歴の公開）は一切変えられない。ソロだけは例外で、いつでも変えられる。改名と、端末だけの設定（効果音など）はルームの設定に含めない | 拒否（`GAME_IN_PROGRESS`） |
| R-26 | **ロール中は次のロールを受け付けない**: ロールを受け付けてから、その演出が終わる（ホストの再生開始の待ち時間〔[Q-39](./08-open-questions.md)〕＋軌跡の長さ〔最大10秒。[Q-28](./08-open-questions.md)〕＋確定表示の時間〔1秒〕）までは「ロール中」とし、進行ルールや代理ロールかどうかに関係なく、次のロールを拒否する。予約（終わったら振る）も、上書き（前の演出を打ち切る）もしない。ソロも同じ | 拒否（`ROLL_IN_PROGRESS`） |
| R-27 | **ゲームを終えるまで履歴を隠す**: 履歴の公開が「ゲーム終了後」で、ゲーム中なら、履歴の一覧・出目の統計・過去のロールの見直しを、ホストを含む全端末で見せない。ゲームを終えたら見せる。いま振ったロールの演出と合計は隠さない。隠すのは表示だけで、記録は今までどおり全端末に配る（ハッシュの照合と再接続に使うため。開発者ツールで覗くことは防がない）。ソロでは選べない（常に見せる） | ― |
| R-28 | **手番順はゲーム中も入れ替えられる**: ホストは、ゲーム開始前にもゲーム中にも手番順を入れ替えられる（ソロでは画面に出さない）。今の手番プレイヤー・振ったかどうか・ラウンドは変えず、次に手番が移るときから、新しい順で手番プレイヤーの次の人に進む。ラウンドは、新しい順の最後から先頭に戻ったときに増える。そのため、入れ替えたラウンドでは、手番が2回来る人や来ない人が出ることがある | 拒否（`FORBIDDEN`） |

### OutcomeGenerator

| # | ルール |
|---|---|
| O-1 | バッグ方式はダイス数4個まで（6^4 = 1,296通り）。5個以上ではバッグを含む方式（バッグ・ハイブリッド）を選べない |
| O-2 | ダイス数や方式を変えたら、バッグは作り直す（残りは捨てる） |
| O-3 | バッグの残りが補充の閾値以下になったら、引く前に補充する。袋が空のまま引くことはない |
| O-4 | ハイブリッドは、振るたびに「バッグで決める割合」（0〜100% の整数。既定は 70%）でバッグか一様ランダムを選ぶ。一様ランダムで決めた回は、袋を減らさない |
| O-5 | 乱数源（`RandomSource`）は差し替えられるようにする（テストで結果を固定するため） |

### TrajectoryPool

| # | ルール |
|---|---|
| T-1 | プールの軌跡は、現在のダイス数の分だけで、既定で最大3個（環境変数 `VITE_TRAJECTORY_POOL_SIZE`。最小2）。ダイス数を変えたら、古いダイス数の軌跡は捨てる |
| T-2 | プールに入れられるのは、事前選別に合格した軌跡だけ（上限時間内に全ダイスが静止し、トレイ内に収まり、傾かずに止まって上面がはっきり決まる） |
| T-3 | 軌跡のダイス数は、それを使うロールのダイス数と一致しなければならない |
| T-4 | 取り出した軌跡はプールから消し、二度と使わない |
| T-5 | 取り出せるのは、現在オンラインのゲスト端末すべてが `deliveredTo` に含まれる軌跡だけ。その中で先に入れたものから |
| T-6 | `trajectoryId` は、同じ `hostSessionId` の中で一意 |
| T-7 | `deliveredTo` に入るのは、ルームにいるゲスト端末だけ。退出した端末は消す（`forgetDevice`）。同じ端末のプレイヤーの人数は関係しない |
| T-8 | プールの軌跡はすべて同じ `formatVersion` で作ったものに限る |
| T-9 | **準備中**: 現在のダイス数のプールに、T-5 で取り出せる軌跡がなければ準備中とし、ロールを拒否する（`NOT_READY`）。オフラインの端末は数えない。準備中かどうかはルームの状態に含めない（`version` とハッシュを変えない） |

### RollHistory

| # | ルール |
|---|---|
| H-1 | 記録は追記だけ。個別の編集・削除はできない |
| H-2 | 通し番号は1から始まり、1ずつ増える。リセットで1に戻る |
| H-3 | リセットはホストだけ |
| H-4 | 保存するのは最大1,000件。超えたら古いものから消す。保存先はホストの localStorage |
| H-5 | 取り消して振り直したときに置き換えられた記録（ほかの記録の `replaces` から指されているもの）は、消さずに「振り直し前」として残す。取り消し線と「振り直し」の印を付けて表示し、統計には数えない。追加で振った記録は通常の記録と区別しない |
| H-6 | 記録には連鎖ハッシュ（`chainHash` = 直前の記録の `chainHash` と、この記録の正規化した内容のハッシュ）を付ける。最新の記録の値が履歴のハッシュ。古い記録を消すときは、消した最後の記録の `chainHash` を `baseHash` に残す。リセットしたら、ルーム ID とリセット回数から決まる初期値からやり直す |
| H-7 | ゲストの複製は、反映後のハッシュがホストと一致しなければ、全量を読み込み直して置き換える（[07 の 1.1](./07-sync-and-architecture.md)） |
| H-8 | 出目の統計は、指定したダイス数の記録だけを数える（ダイス数が違うと合計値の範囲が変わるため）。振り直し前の記録は数えない（H-5） |
| H-9 | 記録には、振った時点のプレイヤー名を残す。表示と書き出しでは、ルームにいるプレイヤーは今の名前、いなくなったプレイヤー（ゲームの合間に外れた端末など）は記録に残した名前を使う |

## ドメインイベント

ホストで確定したルームの変更は、イベントとして全員に配る（[07](./07-sync-and-architecture.md)）。ゲストはこれを当てはめて複製を更新する。
軌跡の準備と配信のイベントはホストの中だけで使う。軌跡そのものは、イベントではなくデータ転送（`TrajectoryOffer`）で送る。

| イベント | 発生元 | 内容 | 配る範囲 | 主な受け手 |
|---|---|---|---|---|
| `DeviceJoined` | Room | 端末 ID と主プレイヤー（ID・名前） | 全員 | 一覧表示、軌跡の準備と配信（後から接続した端末への配信） |
| `DeviceRejoined` | Room | 端末 ID | 全員 | 一覧表示、軌跡の準備と配信（足りない軌跡の配信） |
| `DeviceLeft` | Room | 端末 ID、その端末のプレイヤー ID、理由（退出／強制退室） | 全員 | 一覧表示。強制退室なら本人に通知 |
| `GameStarted` | Room | 手番順、最初の手番プレイヤー | 全員 | 一覧表示。参加・複製の操作を隠す。各端末の軌跡保存庫を空にする |
| `GameEnded` | Room | ― | 全員 | 一覧表示。参加・複製の操作を戻す |
| `PlayerAdded` | Room | 端末 ID と複製したプレイヤー（ID・名前） | 全員 | 一覧表示 |
| `PlayerRemoved` | Room | プレイヤー ID | 全員 | 一覧表示 |
| `PlayerRenamed` | Room | ID・新しい名前 | 全員 | 一覧・履歴表示 |
| `PresenceChanged` | Room | 端末 ID・オンライン／オフライン | 全員 | 一覧表示、軌跡の準備と配信（配信先の変更） |
| `TurnOrderChanged` | Room | 新しい手番順 | 全員 | 一覧表示 |
| `TurnPassed` | Room | 前後の手番プレイヤー、理由（終了／スキップ／退出）、ラウンド | 全員 | 一覧表示・効果音 |
| `RerollRequested` | Room | 手番プレイヤー、取り消す記録の ID | 全員 | 一覧表示。全員に「取り消して振り直す」を、次に振るか手番が移るまで出す |
| `ExtraRollGranted` | Room | 手番プレイヤー | 全員 | 一覧表示。全員に「もう1回振る」を、次に振るか手番が移るまで出す |
| `TurnReverted` | Room | 戻した先の手番プレイヤーと、戻した後の手番の状態 | 全員 | 一覧表示。戻された端末に通知 |
| `DiceSettingsChanged` | Room | 新しいダイス設定（ダイス数・進行ルール） | 全員 | 演出、軌跡の準備と配信（補充するダイス数の切り替え） |
| `HistoryVisibilityChanged` | Room | 履歴の公開（いつでも／ゲーム終了後） | 全員 | 履歴・統計の表示 |
| `OutcomeMethodChanged` | OutcomeGenerator | 方式の種類だけ（バッグの中身は含めない） | 全員 | 設定表示 |
| `DiceRolled` | RollService | ロール記録（出目の組・軌跡の参照・振り直しなら `replaces` など） | 全員 | 演出・履歴・合計カード |
| `HistoryReset` | RollHistory | リセットしたプレイヤー | 全員 | 履歴表示。各端末の軌跡保存庫を空にする |
| `TrajectoryPooled` | TrajectoryPool | 軌跡 ID・ダイス数 | ホストのみ | 事前配信の開始 |
| `TrajectoryPoolLevelChanged` | TrajectoryPool | 軌跡の数と配信状況 | ホストのみ | 準備中かどうかの判定（T-9）、開発用のログ（`console.debug`）。画面には出さない |

## 値オブジェクトの生成規則

| 値オブジェクト | 規則 |
|---|---|
| `DeviceId` | UUID v4。初回起動時に作って localStorage に保存する |
| `PlayerId` | UUID v4。プレイヤーが入室・複製されたときにホストが作る。再接続では `deviceId` から引き直すので、端末には保存しない |
| `PlayerName` | 前後の空白を除いて1〜16文字（見た目の1文字〔書記素〕で数える。絵文字も1文字）。制御文字を含めない。表示幅は UI 側で測る（ドメインは最大文字数だけを持つ）。複製の名前は R-14 |
| `DiceCount` | 1〜10 の整数（3D 配置テーブルが10個まで対応しているため） |
| `DieFace` | 1〜6 の整数 |
| `DiceOutcome` | 出目の数は、そのときのダイス数と一致する。並び順に意味がある（演出で左から並べる。軌跡のダイスの番号と対応する） |
| `AnimationSeed` | 0 以外の 32bit 符号なし整数（XorShift は0を種にできないため）。ホストが軌跡を作るときに決める |
| `TrajectoryId` | `hostSessionId` の中で1から順に振る番号 |
| `HostSessionId` | ホストを起動するたびに作る 32bit の乱数 |
| `FormatVersion` | 軌跡のバイナリ形式・物理パラメータ・トレイの形状を変えたら上げる番号。アプリのビルドに埋め込む |
| `StateHash` | 64bit の非暗号学的ハッシュ（例: xxHash64）。正規化した表現（項目の順序を固定し、浮動小数点を含めない）から計算する。送るときは16進の文字列にする |
| `RollId` | UUID v4 か、`roomId` と通し番号の組 |
