import type { DeviceId } from '../shared/DeviceId'
import { DiceCount } from '../shared/DiceCount'
import { DomainError } from '../shared/DomainError'
import type { PlayerId } from '../shared/PlayerId'
import { PlayerName } from '../shared/PlayerName'
import type { RollId } from '../shared/RollId'
import type { RoomId } from '../shared/RoomId'
import { applyRoomEvent } from './applyRoomEvent'
import type { RollRecord } from '../history/RollRecord'
import type { RoomEvent, StampedRoomEvent } from './RoomEvent'
import type {
  DiceSettings,
  HistoryVisibility,
  OutcomeMethodKind,
  Player,
  Presence,
  RoomDevice,
  RoomState,
  TurnState,
} from './RoomState'
import { nextPlayer, turnForRule } from './turn'

/** 振ってよいときに、ロール記録に入れる値（`Room.assertCanRoll` の結果）。 */
export type RollPermit = {
  /** 実際に振った人。代理ロールならホストの主プレイヤー。 */
  readonly rolledBy: PlayerId
  /** 順番制ならそのときのラウンド。フリーなら `null`。 */
  readonly round: number | null
  /** 取り消して振り直すなら、置き換える記録。 */
  readonly replaces: RollId | null
}

/** ルームを開いたときのダイス設定。2個（カタンの想定。旧実装と同じ）・順番制（Q-02）。 */
const DEFAULT_DICE_SETTINGS: DiceSettings = { diceCount: DiceCount.of(2), turnRule: 'ordered' }
/**
 * ソロを開いたときのダイス設定。フリーにする（Q-59。1人で振るたびに手番を終えなくてよいように）。
 * 1台を回して使うときは、順番制に切り替えられる（R-25）。
 */
const DEFAULT_SOLO_DICE_SETTINGS: DiceSettings = { ...DEFAULT_DICE_SETTINGS, turnRule: 'free' }

/**
 * ルーム（集約）。ホストだけが持ち、変更してよいのもホストだけ（ホスト権威）。
 *
 * 各操作は規則を確かめてからイベントを作り、`applyRoomEvent` で当てはめて、`version` を付けたイベントを返す。
 * 呼び出し側（ホストのアプリケーション層）は、返ったイベントを全員に配る。状態が変わらない操作は空の配列を返す。
 * 規則に反する操作は、拒否理由のコード付きの `DomainError` で拒否する。
 *
 * `actor` は操作した端末。ゲストの端末 ID は、メッセージの中身ではなく接続から分かったものを渡す（07）。
 */
export class Room {
  /** 端末はホストを含めて10台まで（R-1）。 */
  static readonly MAX_DEVICES = 10
  /** プレイヤーは複製を含めて10人まで（R-1）。 */
  static readonly MAX_PLAYERS = 10

  private current: RoomState
  private readonly generatePlayerId: () => PlayerId

  private constructor(state: RoomState, generatePlayerId: () => PlayerId) {
    this.current = state
    this.generatePlayerId = generatePlayerId
  }

  /**
   * ルームを開く。ホスト端末と、その主プレイヤーが入った状態で始まる。
   * ソロはゲーム開始前を飛ばして、開いた時点でゲーム中にする（R-24, Q-51）。
   *
   * @param generatePlayerId プレイヤー ID（UUID v4）を作る関数。乱数源はドメインの外から渡す
   */
  static open(params: {
    roomId: RoomId
    hostDeviceId: DeviceId
    hostName: PlayerName
    solo: boolean
    generatePlayerId: () => PlayerId
  }): Room {
    const host: Player = {
      playerId: params.generatePlayerId(),
      deviceId: params.hostDeviceId,
      name: params.hostName,
      isPrimary: true,
    }
    const diceSettings = params.solo ? DEFAULT_SOLO_DICE_SETTINGS : DEFAULT_DICE_SETTINGS

    return new Room(
      {
        roomId: params.roomId,
        solo: params.solo,
        hostDeviceId: params.hostDeviceId,
        devices: [{ deviceId: params.hostDeviceId, presence: 'online' }],
        players: [host],
        phase: params.solo ? 'playing' : 'lobby',
        turn: params.solo ? turnForRule(null, [host], diceSettings.turnRule) : null,
        diceSettings,
        // ルームの既定は、ゲームを終えるまで隠す。ソロでは隠せない（R-27）
        historyVisibility: params.solo ? 'always' : 'afterGame',
        // 出目生成器の既定（一様ランダム）に合わせる
        outcomeMethodKind: 'uniform',
        version: 0,
      },
      params.generatePlayerId,
    )
  }

  /** 保存しておいた状態から作り直す（ホストのリロード。06 の 4）。 */
  static restore(state: RoomState, generatePlayerId: () => PlayerId): Room {
    return new Room(state, generatePlayerId)
  }

  get state(): RoomState {
    return this.current
  }

  /**
   * 端末が入室する（`Hello` を受け取ったとき）。
   *
   * - ルームにいる端末なら、新しい端末ではなく復帰として扱い、その端末のプレイヤー全員を戻す（R-2）。
   *   名前は使わない。ゲーム中でも復帰はできる（R-21）。すでにオンラインなら何もしない
   * - 新しい端末は、ゲーム開始前だけ入れる（R-20, R-21）。主プレイヤーが1人できる
   */
  join(deviceId: DeviceId, name: PlayerName): readonly StampedRoomEvent[] {
    const existing = this.findDevice(deviceId)
    if (existing !== undefined) {
      return existing.presence === 'offline'
        ? this.record({ type: 'DeviceRejoined', deviceId })
        : []
    }

    this.requireLobby()
    if (
      this.current.devices.length >= Room.MAX_DEVICES ||
      this.current.players.length >= Room.MAX_PLAYERS
    ) {
      throw new DomainError('ROOM_FULL', 'ルームが満員')
    }

    return this.record({
      type: 'DeviceJoined',
      deviceId,
      player: { playerId: this.generatePlayerId(), deviceId, name, isPrimary: true },
    })
  }

  /**
   * 端末にプレイヤーを1人足す（複製。UC-28）。ゲーム開始前だけ（R-20）。
   * 名前は主プレイヤーの名前の末尾に `(n)` を付けたもの（R-14）。手番順の最後に入る（R-15）。
   */
  addPlayer(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireDevice(actor)
    this.requireLobby()
    if (this.current.players.length >= Room.MAX_PLAYERS) {
      throw new DomainError('ROOM_FULL', 'プレイヤーが上限に達している')
    }

    const ownPlayers = this.playersOf(actor)
    const primary = ownPlayers.find((player) => player.isPrimary)
    if (primary === undefined) {
      throw new Error(`主プレイヤーがいない端末: ${actor}`)
    }

    return this.record({
      type: 'PlayerAdded',
      player: {
        playerId: this.generatePlayerId(),
        deviceId: actor,
        name: PlayerName.forDuplicate(
          primary.name,
          ownPlayers.map((player) => player.name),
        ),
        isPrimary: false,
      },
    })
  }

  /** 端末が、複製したプレイヤーを外す（UC-29）。ゲーム開始前だけ（R-20）。主プレイヤーは外せない（R-12）。 */
  removePlayer(actor: DeviceId, playerId: PlayerId): readonly StampedRoomEvent[] {
    this.requireDevice(actor)
    this.requireLobby()
    const player = this.requireOwnPlayer(actor, playerId)
    if (player.isPrimary) {
      throw new DomainError('FORBIDDEN', '主プレイヤーは外せない（外すときは端末ごと退出する）')
    }

    return this.record({ type: 'PlayerRemoved', playerId })
  }

  /** 自分の端末のプレイヤーを改名する（R-13）。ゲーム中もできる。 */
  rename(actor: DeviceId, playerId: PlayerId, name: PlayerName): readonly StampedRoomEvent[] {
    this.requireDevice(actor)
    const player = this.requireOwnPlayer(actor, playerId)
    if (player.name === name) {
      return []
    }

    return this.record({ type: 'PlayerRenamed', playerId, name })
  }

  /**
   * 端末が自分からルームを抜ける（UC-12）。その端末のプレイヤー全員が抜ける。
   * ゲーム開始前だけ（R-20）。ホストは抜けられない（ルームを閉じるのはルームの外の操作。R-4）。
   */
  leave(deviceId: DeviceId): readonly StampedRoomEvent[] {
    this.requireDevice(deviceId)
    if (deviceId === this.current.hostDeviceId) {
      throw new DomainError('FORBIDDEN', 'ホスト端末は退出できない')
    }
    this.requireLobby()

    return this.record(this.deviceLeft(deviceId, 'left'))
  }

  /**
   * ホストが端末をルームから外す（UC-17）。ゲーム中もできる。ホスト端末は外せない（R-4）。
   * その端末のプレイヤーが手番を持っていたら、先に手番を次のプレイヤーに移す（R-6）。
   */
  kick(actor: DeviceId, target: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    if (target === this.current.hostDeviceId) {
      throw new DomainError('FORBIDDEN', 'ホスト端末は強制退室できない')
    }
    this.requireDevice(target)

    const { turn, players } = this.current
    const holdsTurn =
      turn !== null &&
      players.some(
        (player) => player.playerId === turn.currentPlayerId && player.deviceId === target,
      )
    if (turn === null || !holdsTurn) {
      return this.record(this.deviceLeft(target, 'kicked'))
    }

    // 手番を移してから抜けるので、途中の状態でも手番プレイヤーは必ずルームにいる（R-5）
    return this.record(this.turnPassed(turn, 'left', target), this.deviceLeft(target, 'kicked'))
  }

  /** ゲスト端末の接続状態を変える（切断を検知したときなど）。ホスト端末の在室状態はない。 */
  changePresence(deviceId: DeviceId, presence: Presence): readonly StampedRoomEvent[] {
    const device = this.requireDevice(deviceId)
    if (deviceId === this.current.hostDeviceId) {
      throw new DomainError('FORBIDDEN', 'ホスト端末の在室状態は変えられない')
    }
    if (device.presence === presence) {
      return []
    }

    return this.record({ type: 'PresenceChanged', deviceId, presence })
  }

  /**
   * ホストが手番順を並び替える（UC-18）。ホストだけ（R-10）。全プレイヤーを並べた順を渡す。
   * ゲーム中もできる。今の手番・ラウンドは変えず、次に手番が移るときから新しい順で進む（R-28）。
   */
  reorder(actor: DeviceId, playerIds: readonly PlayerId[]): readonly StampedRoomEvent[] {
    this.requireHost(actor)

    const current = this.current.players.map((player) => player.playerId)
    const isPermutation =
      playerIds.length === current.length &&
      new Set(playerIds).size === playerIds.length &&
      playerIds.every((playerId) => current.includes(playerId))
    if (!isPermutation) {
      throw new DomainError('INVALID_VALUE', '手番順には、全プレイヤーを1回ずつ並べる')
    }
    if (playerIds.every((playerId, index) => playerId === current[index])) {
      return []
    }

    return this.record({ type: 'TurnOrderChanged', playerIds: [...playerIds] })
  }

  /**
   * ホストがゲームを開始する（UC-35）。以後、顔ぶれと設定は変えられない（R-20, R-25）。
   * 順番制なら、手番順の先頭のプレイヤーから、ラウンド1で始める（R-23）。
   */
  startGame(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    this.requireLobby()

    const turn = turnForRule(null, this.current.players, this.current.diceSettings.turnRule)

    return this.record({ type: 'GameStarted', firstPlayerId: turn?.currentPlayerId ?? null })
  }

  /**
   * ホストがゲームを終える（UC-36）。手番をなくし、ゲーム開始前に戻る。履歴は消さない（R-23）。
   * ソロにはゲームの開始・終了の操作がない（Q-51）。
   */
  endGame(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    if (this.current.solo) {
      throw new DomainError('FORBIDDEN', 'ソロにはゲームの終了がない')
    }
    this.requirePlaying()

    return this.record({ type: 'GameEnded' })
  }

  /**
   * ホストが手番プレイヤーの手番を飛ばし、次のプレイヤーに移す（UC-15）。順番制だけ（R-9）。
   * 振り直し待ちでも飛ばせる（振り直さずに進めたいときに使う。04 の 2）。
   */
  skipTurn(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    const turn = this.requireTurn()

    return this.record(this.turnPassed(turn, 'skipped'))
  }

  /**
   * 振ってよいかを確かめる（ロールの前。出目生成器と軌跡プールを使う前に呼ぶ）。
   *
   * - ゲーム中だけ（R-24）
   * - 自分の端末のプレイヤーとしてだけ振れる（R-13）。`onBehalf` ならホストが手番プレイヤーの代わりに振る
   *   代理ロール（UC-16）で、順番制だけ
   * - 順番制では手番プレイヤーだけ（R-7）、1手番に1回だけ（R-8）。振り直しか追加ロールを指示されていれば
   *   もう1回振れる（R-17, R-19）。フリーには回数の制限がない
   *
   * ロール中かどうか（R-26）と準備中かどうか（T-9）は、ルームの外で確かめる。
   *
   * @returns 記録に入れる値。実際に振った人（代理ロールならホストの主プレイヤー）、ラウンド（フリーなら `null`）、
   *   取り消して振り直すなら置き換える記録
   */
  assertCanRoll(
    actor: DeviceId,
    playerId: PlayerId,
    options: { onBehalf?: boolean } = {},
  ): RollPermit {
    this.requireDevice(actor)
    this.requirePlaying()

    const { turn } = this.current
    let rolledBy = playerId
    if (options.onBehalf === true) {
      this.requireHost(actor)
      if (turn === null) {
        throw new DomainError('FORBIDDEN', 'フリーでは代理で振れない')
      }
      rolledBy = this.primaryOf(actor)
    } else {
      this.requireOwnPlayer(actor, playerId)
    }

    if (turn === null) {
      return { rolledBy, round: null, replaces: null }
    }
    if (turn.currentPlayerId !== playerId) {
      throw new DomainError('NOT_YOUR_TURN', '手番プレイヤーではない')
    }
    if (turn.lastRollId !== null && turn.pendingRoll === null) {
      throw new DomainError('ALREADY_ROLLED', 'この手番にはもう振った')
    }

    return {
      rolledBy,
      round: turn.round,
      replaces: turn.pendingRoll === 'reroll' ? turn.lastRollId : null,
    }
  }

  /**
   * ダイスが振られたことを記録する（`RollHistory.createRecord` で作った記録を渡す）。
   * `assertCanRoll` と同じ判定をし直し、記録のラウンド・置き換える記録・振った人が判定と合わなければ拒否する。
   * 順番制なら手番は「ロール済み」になる。返った `DiceRolled` を履歴にも当てはめる。
   */
  markRolled(
    actor: DeviceId,
    record: RollRecord,
    options: { onBehalf?: boolean } = {},
  ): readonly StampedRoomEvent[] {
    const allowed = this.assertCanRoll(actor, record.playerId, options)
    if (
      record.round !== allowed.round ||
      record.replaces !== allowed.replaces ||
      record.rolledBy !== allowed.rolledBy
    ) {
      throw new DomainError('INVALID_VALUE', 'ロール記録が、振ってよいかの判定と合わない')
    }

    return this.record({ type: 'DiceRolled', record })
  }

  /**
   * ホストが履歴を消す（UC-19）。ホストだけ（H-3）。ゲーム中もできる。
   * ルームの状態は変わらないが、取りこぼしを検出できるように、ルームのイベントの列に載せて `version` を進める。
   */
  resetHistory(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)

    return this.record({ type: 'HistoryReset', resetBy: this.primaryOf(actor) })
  }

  /**
   * 手番プレイヤーが手番を終え、次のプレイヤーに渡す（UC-08）。順番制だけ（R-9）。
   * 振る前は終えられない。振り直しを指示されている間も終えられない（R-17）。追加ロールは振らずに終えてよい（R-19）。
   */
  endTurn(actor: DeviceId, playerId: PlayerId): readonly StampedRoomEvent[] {
    this.requireDevice(actor)
    const turn = this.requireTurn()
    this.requireOwnPlayer(actor, playerId)
    if (turn.currentPlayerId !== playerId) {
      throw new DomainError('NOT_YOUR_TURN', '手番プレイヤーではない')
    }
    if (turn.pendingRoll === 'reroll') {
      throw new DomainError('REROLL_REQUIRED', '振り直すまで手番を終えられない')
    }
    if (turn.lastRollId === null) {
      throw new DomainError('FORBIDDEN', '振る前は手番を終えられない')
    }

    return this.record(this.turnPassed(turn, 'ended'))
  }

  /**
   * ホストが、手番プレイヤーの直前の結果を取り消して振り直させる（UC-32）。
   * 振った後、手番を終える前（ロール済み）だけ（R-17）。前の記録は、振り直したときに置き換えられる。
   */
  requestReroll(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    const turn = this.requireRolledTurn()

    return this.record({
      type: 'RerollRequested',
      playerId: turn.currentPlayerId,
      rollId: turn.lastRollId,
    })
  }

  /**
   * ホストが、手番プレイヤーに追加でもう1回振らせる（UC-34）。
   * 振った後、手番を終える前（ロール済み）だけ（R-19）。追加で振った後に、また指示することもできる。
   */
  grantExtraRoll(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    const turn = this.requireRolledTurn()

    return this.record({ type: 'ExtraRollGranted', playerId: turn.currentPlayerId })
  }

  /**
   * ホストが、手番を直前のプレイヤーに戻す（UC-33）。新しい手番プレイヤーがまだ振っていない間だけで、
   * 戻せるのは1つ前まで（R-18）。戻した手番は、終える直前の状態（振り済みか・どのロールが有効か・ラウンド）になる。
   */
  revertTurn(actor: DeviceId): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    const turn = this.requireTurn()
    const { previous } = turn
    if (previous === null || turn.lastRollId !== null || turn.pendingRoll !== null) {
      throw new DomainError('FORBIDDEN', '手番を戻せない')
    }

    return this.record({
      type: 'TurnReverted',
      fromPlayerId: turn.currentPlayerId,
      turn: {
        currentPlayerId: previous.playerId,
        round: previous.round,
        lastRollId: previous.lastRollId,
        pendingRoll: null,
        previous: null,
      },
    })
  }

  /**
   * ホストがダイス設定（ダイス数・進行ルール）を変える（UC-13, UC-31）。
   * ゲーム中は変えられない。ソロだけはいつでも変えられる（R-10, R-25）。
   * ソロでゲーム中に進行ルールを変えたら、順番制なら手番順の先頭から始め、フリーなら手番をなくす（R-16）。
   */
  changeDiceSettings(actor: DeviceId, diceSettings: DiceSettings): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    this.requireSettingsChangeable()
    const current = this.current.diceSettings
    if (
      current.diceCount === diceSettings.diceCount &&
      current.turnRule === diceSettings.turnRule
    ) {
      return []
    }

    return this.record({ type: 'DiceSettingsChanged', diceSettings: { ...diceSettings } })
  }

  /**
   * ホストが履歴の公開を変える（UC-38）。ゲーム中は変えられない（R-25）。
   * ソロでは「ゲーム終了後」を選べない（R-27）。
   */
  changeHistoryVisibility(
    actor: DeviceId,
    historyVisibility: HistoryVisibility,
  ): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    if (this.current.solo && historyVisibility === 'afterGame') {
      throw new DomainError('FORBIDDEN', 'ソロでは履歴を隠せない')
    }
    this.requireSettingsChangeable()
    if (this.current.historyVisibility === historyVisibility) {
      return []
    }

    return this.record({ type: 'HistoryVisibilityChanged', historyVisibility })
  }

  /**
   * ホストが出目方式を変えた（UC-14）。全員に種類だけを知らせる（Q-15）。ゲーム中は変えられない（ソロは例外。R-25）。
   * 方式で振れるダイス数の確認と、出目生成器の設定は、呼び出し元（ホスト）が行う。
   */
  changeOutcomeMethod(actor: DeviceId, methodKind: OutcomeMethodKind): readonly StampedRoomEvent[] {
    this.requireHost(actor)
    this.requireSettingsChangeable()
    if (this.current.outcomeMethodKind === methodKind) {
      return []
    }

    return this.record({ type: 'OutcomeMethodChanged', methodKind })
  }

  private record(...events: RoomEvent[]): readonly StampedRoomEvent[] {
    return events.map((event) => {
      this.current = applyRoomEvent(this.current, event)

      return { version: this.current.version, event }
    })
  }

  private deviceLeft(deviceId: DeviceId, reason: 'left' | 'kicked'): RoomEvent {
    return {
      type: 'DeviceLeft',
      deviceId,
      playerIds: this.playersOf(deviceId).map((player) => player.playerId),
      reason,
    }
  }

  private findDevice(deviceId: DeviceId): RoomDevice | undefined {
    return this.current.devices.find((device) => device.deviceId === deviceId)
  }

  private playersOf(deviceId: DeviceId): Player[] {
    return this.current.players.filter((player) => player.deviceId === deviceId)
  }

  private requireDevice(deviceId: DeviceId): RoomDevice {
    const device = this.findDevice(deviceId)
    if (device === undefined) {
      throw new DomainError('NOT_JOINED', `ルームにいない端末: ${deviceId}`)
    }

    return device
  }

  private requireHost(actor: DeviceId): void {
    if (actor !== this.current.hostDeviceId) {
      throw new DomainError('FORBIDDEN', 'ホストだけができる操作')
    }
  }

  /** 端末が操作できるのは、自分のプレイヤーだけ（R-13）。 */
  private requireOwnPlayer(actor: DeviceId, playerId: PlayerId): Player {
    const player = this.current.players.find((candidate) => candidate.playerId === playerId)
    if (player === undefined || player.deviceId !== actor) {
      throw new DomainError('NOT_YOUR_PLAYER', `この端末のプレイヤーではない: ${playerId}`)
    }

    return player
  }

  private requireLobby(): void {
    if (this.current.phase !== 'lobby') {
      throw new DomainError('GAME_IN_PROGRESS', 'ゲーム中にはできない操作')
    }
  }

  /** 手番を次のプレイヤーに移すイベント。 */
  private turnPassed(
    turn: TurnState,
    reason: 'ended' | 'skipped' | 'left',
    leavingDeviceId?: DeviceId,
  ): RoomEvent {
    const next = nextPlayer(this.current.players, turn, leavingDeviceId)

    return {
      type: 'TurnPassed',
      fromPlayerId: turn.currentPlayerId,
      toPlayerId: next.playerId,
      reason,
      round: next.round,
    }
  }

  private primaryOf(deviceId: DeviceId): PlayerId {
    const primary = this.playersOf(deviceId).find((player) => player.isPrimary)
    if (primary === undefined) {
      throw new Error(`主プレイヤーがいない端末: ${deviceId}`)
    }

    return primary.playerId
  }

  /** 手番プレイヤーが振った後、手番を終える前（ロール済み）の手番。 */
  private requireRolledTurn(): TurnState & { readonly lastRollId: RollId } {
    const turn = this.requireTurn()
    const { lastRollId } = turn
    if (lastRollId === null || turn.pendingRoll !== null) {
      throw new DomainError('FORBIDDEN', '手番プレイヤーが振った後、次の指示を出す前だけできる')
    }

    return { ...turn, lastRollId }
  }

  private requirePlaying(): void {
    if (this.current.phase !== 'playing') {
      throw new DomainError('GAME_NOT_STARTED', 'ゲーム開始前にはできない操作')
    }
  }

  /** ゲーム中・順番制の手番。フリーには手番がない（R-9）。 */
  private requireTurn(): TurnState {
    this.requirePlaying()
    const { turn } = this.current
    if (turn === null) {
      throw new DomainError('FORBIDDEN', 'フリーには手番がない')
    }

    return turn
  }

  private requireSettingsChangeable(): void {
    if (!this.current.solo) {
      this.requireLobby()
    }
  }
}
