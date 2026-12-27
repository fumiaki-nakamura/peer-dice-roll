<script setup lang="ts">
import {
  ChartColumn,
  Check,
  ChevronRight,
  Circle,
  CircleQuestionMark,
  CircleOff,
  CircleStop,
  Crown,
  Dices,
  Flag,
  GripVertical,
  Hourglass,
  Pencil,
  Play,
  Plus,
  SkipForward,
  Smartphone,
  StepBack,
  Trash,
  Undo2,
  UserMinus,
  UserPlus,
  UserX,
} from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AppMode } from '../../app/AppContext'
import type { RollRecord } from '../../domain/history/RollRecord'
import type { RenderQuality } from '../../application/ports/Storage'
import {
  BagMethod,
  HybridMethod,
  OutcomeMethod,
  UniformMethod,
} from '../../domain/outcome/OutcomeMethod'
import {
  type HistoryVisibility,
  type OutcomeMethodKind,
  type TurnRule,
  isHistoryHidden,
} from '../../domain/room/RoomState'
import { DiceCount } from '../../domain/shared/DiceCount'
import { DiceOutcome } from '../../domain/shared/DiceOutcome'
import type { DeviceId } from '../../domain/shared/DeviceId'
import type { PlayerId } from '../../domain/shared/PlayerId'
import type { PlayerName } from '../../domain/shared/PlayerName'
import { type ActionResult, roomActions } from '../composables/roomActions'
import { useDragSort } from '../composables/useDragSort'
import { useUiServices } from '../context'
import type { RoomView } from '../composables/useRoom'
import { errorMessage } from '../messages'
import { rollTargetOf } from '../rollTarget'
import type { SheetName } from '../sheet'
import BottomSheet from './BottomSheet.vue'
import DiceStage from './DiceStage.vue'
import DieFaceIcon from './DieFaceIcon.vue'
import HistoryList from './HistoryList.vue'
import IconButton from './IconButton.vue'
import NameForm from './NameForm.vue'
import OutcomeMethodHelp from './OutcomeMethodHelp.vue'
import StatsDialog from './StatsDialog.vue'

/** ルームの画面。プレイヤー一覧・ホストの操作・3D の演出と合計カード・振る・履歴。 */
const props = defineProps<{
  mode: AppMode
  view: RoomView
  /** この端末の端末 ID。 */
  deviceId: DeviceId
  /** 描画の品質。変わったら、キャンバスを作り直す（アンチエイリアスは WebGL を作るときにしか決められないため）。 */
  renderQuality: RenderQuality
  /** 開いているシート。 */
  sheet: SheetName | null
}>()
const emit = defineEmits<{ closeSheet: [] }>()

const i18n = useI18n()
const error = ref<string | null>(null)
/** フリーで端末に2人以上いるときに選んだプレイヤー（端末の画面だけの状態。04 の 3.1）。 */
const selected = ref<PlayerId | null>(null)
/** 名前を変えているプレイヤー（自分の端末のプレイヤーだけ。R-13）。 */
const renaming = ref<PlayerId | null>(null)

const actions = computed(() => roomActions(props.mode))
const isHost = computed(() => props.mode.kind !== 'guest')
const room = computed(() => props.view.room)
const solo = computed(() => room.value?.solo === true)
const lobby = computed(() => room.value?.phase === 'lobby')
/** オンラインの端末の数（接続台数。UC-22）。 */
const onlineDevices = computed(
  () => room.value?.devices.filter((device) => device.presence === 'online').length ?? 0,
)
/** 端末の在室状態（プレイヤー一覧の印。07 の U-2）。 */
const presences = computed(
  () => new Map(room.value?.devices.map((device) => [device.deviceId, device.presence]) ?? []),
)
const presenceOf = (deviceId: DeviceId): 'online' | 'offline' =>
  presences.value.get(deviceId) === 'offline' ? 'offline' : 'online'
/** 接続台数の文言。英語は1台なら単数形にする（3つ目の引数で単数と複数を選ぶ）。 */
const devicesLabel = computed(() =>
  i18n.t('connection.devices', { count: onlineDevices.value }, onlineDevices.value),
)
/** 接続の品質の読み上げ（電波の本数は形と色で示すので、文字でも伝える。07 の U-2）。 */
const qualityLabel = computed(() =>
  i18n.t(
    props.view.linkQuality === null
      ? 'connection.measuring'
      : `connection.quality${props.view.linkQuality}`,
  ),
)
/** 履歴を隠しているか（履歴の公開が「ゲーム終了後」で、ゲーム中。R-27）。 */
const historyHidden = computed(() => room.value !== null && isHistoryHidden(room.value))
const turn = computed(() => room.value?.turn ?? null)
const nameOf = (playerId: PlayerId): string =>
  room.value?.players.find((player) => player.playerId === playerId)?.name ?? ''
const currentNames = computed(
  () => new Map<PlayerId, PlayerName>(room.value?.players.map((p) => [p.playerId, p.name]) ?? []),
)

const target = computed(() =>
  room.value === null ? null : rollTargetOf(room.value, props.deviceId, selected.value),
)
/** ホストにロールを要求している間（04 の3章の「要求中」）。 */
const requesting = ref(false)
/** 演出中のロール（結果をまだ見せない）。確定したら `null`。 */
const rollingRecord = computed<RollRecord | null>(() => {
  const { playback } = props.view
  return playback.kind === 'receiving' || playback.kind === 'animating' ? playback.record : null
})
/**
 * 合計カードに出すもの。転がり中は描いている姿勢の上面の合計（09 の5章の3）、確定したらロールの合計。
 * 待機中は最後のロールの合計を出したままにする。
 */
const sumCard = computed<{ rolling: boolean; sum: number | null }>(() => {
  const { playback, lastRoll } = props.view
  if (playback.kind === 'receiving') {
    return { rolling: true, sum: null }
  }
  if (playback.kind === 'animating') {
    return { rolling: true, sum: playback.topSum }
  }
  if (playback.kind === 'reviewing') {
    return playback.finished
      ? { rolling: false, sum: DiceOutcome.sum(playback.record.outcome) }
      : { rolling: true, sum: playback.topSum }
  }
  const record = playback.kind === 'settled' ? playback.record : lastRoll

  return { rolling: false, sum: record === null ? null : DiceOutcome.sum(record.outcome) }
})
/** 演出していないときに、3D のダイスで見せる出目。合計カードと同じロールにそろえる。 */
const restingFaces = computed(() => {
  const { playback, lastRoll } = props.view
  if (playback.kind === 'settled') {
    return playback.record.outcome.faces
  }

  return playback.kind === 'idle' ? (lastRoll?.outcome.faces ?? null) : null
})
/** 「ダイスを振る」を押せるか。準備中でなく、ロールするプレイヤーが決まっていて、演出が待機に戻っている（04 の3章）。 */
const canRoll = computed(
  () =>
    props.view.ready &&
    target.value?.kind === 'player' &&
    // 見直しは自分の端末だけの再生なので、振るのを妨げない（振ったら見直しを打ち切る。09 の6）
    (props.view.playback.kind === 'idle' || props.view.playback.kind === 'reviewing') &&
    !requesting.value,
)
const ownPlayerIds = computed(
  () =>
    room.value?.players.filter((p) => p.deviceId === props.deviceId).map((p) => p.playerId) ?? [],
)
/** 手番を終えられるか（順番制で、自分の端末のプレイヤーの手番、振った後）。 */
const canEndTurn = computed(() => {
  const current = turn.value
  return (
    current !== null &&
    ownPlayerIds.value.includes(current.currentPlayerId) &&
    current.lastRollId !== null &&
    current.pendingRoll !== 'reroll'
  )
})
/** 選べるダイス数。袋を使う方式なら4個まで（O-1, UC-13）。 */
const diceCounts = computed(() => {
  const max = room.value?.outcomeMethodKind === 'uniform' ? DiceCount.MAX : BagMethod.MAX_DICE_COUNT
  return Array.from({ length: max }, (_, i) => i + 1)
})

/** バッグとハイブリッドのパラメータ（ホストの画面で編集する分）。今の出目生成器の設定から始める。 */
type MethodParams = Omit<HybridMethod, 'kind'>
function bagParamsOf(mode: AppMode): MethodParams {
  const method = mode.kind === 'guest' ? null : mode.session.outcomeMethod
  const { bagPercent, setCount, refillThreshold, refillSetCount } = HybridMethod.create(
    method === null || method.kind === 'uniform'
      ? {}
      : {
          bagPercent: method.kind === 'hybrid' ? method.bagPercent : undefined,
          setCount: method.setCount,
          refillThreshold: method.refillThreshold,
          refillSetCount: method.refillSetCount,
        },
  )
  return { bagPercent, setCount, refillThreshold, refillSetCount }
}
const bag = ref<MethodParams>(bagParamsOf(props.mode))
watch(
  () => props.mode,
  (mode) => (bag.value = bagParamsOf(mode)),
)

async function perform(action: () => Promise<ActionResult>): Promise<void> {
  const result = await action()
  error.value = result.ok ? null : errorMessage(i18n, result.code)
}

function confirmed(message: string): boolean {
  return window.confirm(message)
}

async function roll(): Promise<void> {
  const current = target.value
  if (current?.kind !== 'player' || !canRoll.value) {
    return
  }
  requesting.value = true
  try {
    await perform(() => actions.value.roll(current.playerId))
  } finally {
    requesting.value = false
  }
  selected.value = null
}

/** 手番順の並び替え（UC-18）。ホストだけで、ゲーム中もできる（R-28）。 */
const canReorder = computed(
  () => isHost.value && !solo.value && (room.value?.players.length ?? 0) > 1,
)
const sorting = useDragSort<PlayerId>(
  () => room.value?.players.map((player) => player.playerId) ?? [],
  (playerIds) => void perform(() => actions.value.reorder(playerIds)),
)
const { draggingId } = sorting
// ドラッグの途中でシートが閉じたら、並び替えをやめる
watch(() => props.sheet, sorting.cancel)

/** 出目の統計を開いているか（UC-11）。履歴を閉じたら、統計も閉じる。 */
const statsOpen = ref(false)
watch(
  () => props.sheet === 'history' && !historyHidden.value,
  () => (statsOpen.value = false),
)

/** ゲームを始める。始まったら、ダイスが見えるようにシートを閉じる。 */
async function startGame(): Promise<void> {
  await perform(() => actions.value.startGame())
  emit('closeSheet')
}

function endTurn(): Promise<void> {
  const current = turn.value
  return current === null
    ? Promise.resolve()
    : perform(() => actions.value.endTurn(current.currentPlayerId))
}

function changeDiceCount(event: Event): Promise<void> {
  const diceCount = DiceCount.of(Number((event.target as HTMLSelectElement).value))
  const turnRule = room.value!.diceSettings.turnRule
  return perform(() => actions.value.changeDiceSettings({ diceCount, turnRule }))
}

/** 今のパラメータで、出目方式を作る。 */
function outcomeMethodOf(kind: OutcomeMethodKind): OutcomeMethod {
  switch (kind) {
    case 'uniform':
      return UniformMethod.create()
    case 'bag':
      return BagMethod.create(bag.value)
    case 'hybrid':
      return HybridMethod.create(bag.value)
  }
}

/** 出目方式を変える（UC-14）。 */
function changeOutcomeMethod(kind: OutcomeMethodKind): Promise<void> {
  return perform(() => actions.value.changeOutcomeMethod(outcomeMethodOf(kind)))
}

/** 出目方式の説明を開いているか。 */
const helpOpen = ref(false)

const PARAM_RANGES: Record<keyof MethodParams, readonly [min: number, max: number]> = {
  bagPercent: [HybridMethod.BAG_PERCENT_MIN, HybridMethod.BAG_PERCENT_MAX],
  setCount: [BagMethod.SET_COUNT_MIN, BagMethod.SET_COUNT_MAX],
  refillThreshold: [0, 6 ** BagMethod.MAX_DICE_COUNT * BagMethod.SET_COUNT_MAX],
  refillSetCount: [BagMethod.SET_COUNT_MIN, BagMethod.SET_COUNT_MAX],
}

/** バッグ・ハイブリッドのパラメータを1つ変える。範囲の外は、範囲の端に収める。 */
function changeBagParam(key: keyof MethodParams, event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const value = Math.round(Number(input.value))
  const [min, max] = PARAM_RANGES[key]
  const clamped = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : bag.value[key]
  input.value = String(clamped)
  bag.value = { ...bag.value, [key]: clamped }
  return changeOutcomeMethod(room.value!.outcomeMethodKind)
}

function changeTurnRule(event: Event): Promise<void> {
  const turnRule = (event.target as HTMLSelectElement).value as TurnRule
  const diceCount = room.value!.diceSettings.diceCount
  return perform(() => actions.value.changeDiceSettings({ diceCount, turnRule }))
}

/** 自分の端末のプレイヤー（複製を含む）の名前を変える（UC-01）。ゲーム中でも変えられる（R-25）。 */
async function renamePlayer(playerId: PlayerId, name: string): Promise<void> {
  await perform(() => actions.value.rename(playerId, name))
  if (error.value === null) {
    renaming.value = null
  }
}

/** 見直しを始められるか（本番の再生中は始められない。09 の6）。 */
const canReview = computed(
  () => props.view.playback.kind === 'idle' || props.view.playback.kind === 'reviewing',
)
const reviewing = computed(() =>
  props.view.playback.kind === 'reviewing' ? props.view.playback.record : null,
)
const { stage } = useUiServices()

/**
 * 過去のロールを見直す（UC-37）。自分の端末だけで再生し、ほかの端末には何も送らない。
 * 続けて別の記録も見直せるよう、履歴は開いたままにする（ダイスは履歴の上に見えている）。
 */
function startReview(record: RollRecord): void {
  void props.mode.session.playback.startReview(record)
}

/** 見直しを終える。ダイス数の違う記録を見直したなら、今のダイス数に並べ直す（出目は `restingFaces` で戻る）。 */
function endReview(): void {
  props.mode.session.playback.endReview()
  if (room.value !== null) {
    stage.showDice(room.value.diceSettings.diceCount, null)
  }
}

function changeHistoryVisibility(event: Event): Promise<void> {
  const visibility = (event.target as HTMLSelectElement).value as HistoryVisibility
  return perform(() => actions.value.changeHistoryVisibility(visibility))
}

function endGame(): Promise<void> {
  return confirmed(i18n.t('room.endGameConfirm'))
    ? perform(() => actions.value.endGame())
    : Promise.resolve()
}

/** もう1回のロールを指示し、通ったら、ダイスの上の知らせが見えるようにシートを閉じる。 */
async function requestRoll(action: () => Promise<ActionResult>): Promise<void> {
  await perform(action)
  if (error.value === null) {
    emit('closeSheet')
  }
}

function requestReroll(): Promise<void> {
  const current = turn.value
  return current !== null &&
    confirmed(i18n.t('turn.rerollConfirm', { name: nameOf(current.currentPlayerId) }))
    ? requestRoll(() => actions.value.requestReroll())
    : Promise.resolve()
}

function kick(deviceId: DeviceId, name: string): Promise<void> {
  return confirmed(i18n.t('room.kickConfirm', { name }))
    ? perform(() => actions.value.kick(deviceId))
    : Promise.resolve()
}

function resetHistory(): Promise<void> {
  return confirmed(i18n.t('history.resetConfirm'))
    ? perform(() => actions.value.resetHistory())
    : Promise.resolve()
}
</script>

<template>
  <div v-if="room !== null" class="room-panel">
    <p v-if="error !== null" class="error" role="alert">{{ error }}</p>
    <!-- 項目は、すき間を空けて並べる（区切りの記号は言語に依存させない） -->
    <p class="status">
      <span v-if="!solo" class="phase">{{ i18n.t(lobby ? 'room.lobby' : 'room.playing') }}</span>
      <span v-if="turn !== null" class="round">
        {{ i18n.t('turn.round', { round: turn.round }) }}
      </span>
      <span v-if="turn !== null" class="current-turn">
        {{ i18n.t('turn.current', { name: nameOf(turn.currentPlayerId) }) }}
      </span>
      <!-- 接続台数と接続の品質（UC-22。電波の本数。07 の U-2） -->
      <span
        v-if="!solo"
        class="connection"
        :aria-label="i18n.t('connection.label', { devices: devicesLabel, quality: qualityLabel })"
        :title="qualityLabel"
      >
        <span class="signal" :data-quality="view.linkQuality ?? 'unknown'" aria-hidden="true">
          <span v-for="bar in 3" :key="bar" :class="{ on: (view.linkQuality ?? 0) >= bar }" />
        </span>
        <span aria-hidden="true">{{ devicesLabel }}</span>
      </span>
      <!-- 出目方式は全員に見せる（Q-15）。バッグの残りは見せない -->
      <span v-if="!solo" class="outcome-method">
        {{ i18n.t('settings.outcomeMethod') }}: {{ i18n.t(`settings.${room.outcomeMethodKind}`) }}
      </span>
    </p>

    <!-- 振る（UC-07） -->
    <section class="roll">
      <DiceStage
        v-if="room !== null"
        :key="renderQuality"
        :dice-count="room.diceSettings.diceCount"
        :faces="restingFaces"
        :rolling="sumCard.rolling"
        :sum="sumCard.sum"
      >
        <!-- ホストが指示したもう1回のロール。次に振るか手番が移るまで、全端末で出す（04 の 2.1） -->
        <div class="pending-roll" role="status">
          <span v-if="turn?.pendingRoll === 'reroll'" class="reroll">
            <Undo2 />{{ i18n.t('turn.pendingReroll') }}
          </span>
          <span v-else-if="turn?.pendingRoll === 'extraRoll'" class="extra-roll">
            <Plus />{{ i18n.t('turn.pendingExtraRoll') }}
          </span>
        </div>
      </DiceStage>
      <!-- 見直し中（UC-37）。振れば打ち切られる。履歴を開いている間は、履歴の見出しの横に終えるボタンを出す -->
      <p v-if="reviewing !== null && sheet !== 'history'" class="reviewing" role="status">
        {{ i18n.t('roll.reviewing', { seq: reviewing.sequenceNo }) }}
        <button type="button" class="small end-review" @click="endReview">
          <CircleStop />{{ i18n.t('roll.endReview') }}
        </button>
      </p>
      <!-- 履歴を開いている間は隠し、その高さをダイスと履歴に使う -->
      <div v-show="sheet !== 'history'" class="roll-controls">
        <div v-if="rollingRecord !== null" class="last-roll rolling">
          <span class="faces"><Dices /></span>
          <span>{{ i18n.t('roll.rolling') }}</span>
          <span class="muted">{{
            currentNames.get(rollingRecord.playerId) ?? rollingRecord.playerName
          }}</span>
        </div>
        <div v-else-if="view.lastRoll !== null" class="last-roll">
          <!-- ダイスが多いときは小さくして、スマホの幅に収める -->
          <span class="faces" :class="{ many: view.lastRoll.outcome.faces.length > 5 }">
            <DieFaceIcon
              v-for="(face, index) in view.lastRoll.outcome.faces"
              :key="index"
              :face="face"
            />
          </span>
          <span class="sum">
            {{ i18n.t('roll.sum') }} {{ DiceOutcome.sum(view.lastRoll.outcome) }}
          </span>
          <span class="muted">{{
            currentNames.get(view.lastRoll.playerId) ?? view.lastRoll.playerName
          }}</span>
        </div>
        <div v-else class="last-roll" />

        <label v-if="target?.kind === 'choose' || (selected !== null && target?.kind === 'player')">
          {{ i18n.t('roll.choosePlayer') }}
          <select v-model="selected">
            <option :value="null" disabled>—</option>
            <option v-for="playerId in ownPlayerIds" :key="playerId" :value="playerId">
              {{ nameOf(playerId) }}
            </option>
          </select>
        </label>

        <!-- いちばん使う操作。いつも同じ場所に置く -->
        <div class="main-actions">
          <button
            v-if="isHost && !solo && lobby"
            type="button"
            class="primary start-game"
            @click="startGame"
          >
            <Play />{{ i18n.t('room.startGame') }}
          </button>
          <button type="button" class="primary" :disabled="!canRoll" @click="roll">
            <template v-if="!view.ready"><Hourglass />{{ i18n.t('roll.preparing') }}</template>
            <template v-else-if="target?.kind === 'player' && ownPlayerIds.length > 1">
              <Dices />{{ i18n.t('roll.rollAs', { name: nameOf(target.playerId) }) }}
            </template>
            <template v-else><Dices />{{ i18n.t('roll.roll') }}</template>
          </button>
          <button v-if="canEndTurn" type="button" class="primary end-turn" @click="endTurn">
            <Check />{{ i18n.t('turn.endTurn') }}
          </button>
        </div>
      </div>
    </section>

    <!-- ときどき使う操作は、下のタブから開くシートにまとめる（07 の U-9） -->
    <BottomSheet
      v-if="isHost && (lobby || solo)"
      :open="sheet === 'dice'"
      :title="i18n.t('tabs.dice')"
      :error="error"
      @close="emit('closeSheet')"
    >
      <!-- 設定: ゲーム開始前とソロだけ（R-25） -->
      <section v-if="isHost && (lobby || solo)" class="settings">
        <label>
          {{ i18n.t('settings.diceCount') }}
          <select :value="room.diceSettings.diceCount" @change="changeDiceCount">
            <option v-for="count in diceCounts" :key="count" :value="count">{{ count }}</option>
          </select>
        </label>
        <label>
          {{ i18n.t('settings.turnRule') }}
          <select :value="room.diceSettings.turnRule" @change="changeTurnRule">
            <option value="ordered">{{ i18n.t('settings.ordered') }}</option>
            <option value="free">{{ i18n.t('settings.free') }}</option>
          </select>
        </label>
        <!-- 「？」を押しても選ぶ欄が反応しないよう、ボタンは label の外に置く -->
        <div class="with-help">
          <label for="outcome-method">{{ i18n.t('settings.outcomeMethod') }}</label>
          <IconButton
            class="outcome-help-button"
            :label="i18n.t('settings.help.open')"
            aria-haspopup="dialog"
            @click="helpOpen = true"
          >
            <CircleQuestionMark />
          </IconButton>
          <select
            id="outcome-method"
            class="outcome-method"
            :value="room.outcomeMethodKind"
            @change="
              changeOutcomeMethod(($event.target as HTMLSelectElement).value as OutcomeMethodKind)
            "
          >
            <option value="uniform">{{ i18n.t('settings.uniform') }}</option>
            <option value="bag">{{ i18n.t('settings.bag') }}</option>
            <option value="hybrid">{{ i18n.t('settings.hybrid') }}</option>
          </select>
        </div>
        <!-- バッグとハイブリッドのパラメータ（O-3, O-4） -->
        <div v-if="room.outcomeMethodKind !== 'uniform'" class="bag-params">
          <label v-if="room.outcomeMethodKind === 'hybrid'">
            {{ i18n.t('settings.bagPercent') }}
            <input
              class="bag-percent"
              type="number"
              inputmode="numeric"
              :min="HybridMethod.BAG_PERCENT_MIN"
              :max="HybridMethod.BAG_PERCENT_MAX"
              :value="bag.bagPercent"
              @change="changeBagParam('bagPercent', $event)"
            />
          </label>
          <label>
            {{ i18n.t('settings.bagSetCount') }}
            <input
              class="bag-set-count"
              type="number"
              inputmode="numeric"
              :min="BagMethod.SET_COUNT_MIN"
              :max="BagMethod.SET_COUNT_MAX"
              :value="bag.setCount"
              @change="changeBagParam('setCount', $event)"
            />
          </label>
          <label>
            {{ i18n.t('settings.bagRefillThreshold') }}
            <input
              class="bag-refill-threshold"
              type="number"
              inputmode="numeric"
              min="0"
              :value="bag.refillThreshold"
              @change="changeBagParam('refillThreshold', $event)"
            />
          </label>
          <label>
            {{ i18n.t('settings.bagRefillSetCount') }}
            <input
              class="bag-refill-set-count"
              type="number"
              inputmode="numeric"
              :min="BagMethod.SET_COUNT_MIN"
              :max="BagMethod.SET_COUNT_MAX"
              :value="bag.refillSetCount"
              @change="changeBagParam('refillSetCount', $event)"
            />
          </label>
        </div>
        <!-- 履歴の公開（UC-38）。ソロでは選べない（R-27） -->
        <label v-if="!solo">
          {{ i18n.t('settings.historyVisibility') }}
          <select
            class="history-visibility"
            :value="room.historyVisibility"
            @change="changeHistoryVisibility"
          >
            <option value="always">{{ i18n.t('settings.historyAlways') }}</option>
            <option value="afterGame">{{ i18n.t('settings.historyAfterGame') }}</option>
          </select>
        </label>
      </section>
    </BottomSheet>
    <OutcomeMethodHelp v-if="helpOpen" @close="helpOpen = false" />
    <BottomSheet
      v-if="!solo"
      :open="sheet === 'players'"
      :title="i18n.t('tabs.players')"
      :error="error"
      @close="emit('closeSheet')"
    >
      <!--
        ホストのゲームの操作。取り消せない・取り違えると困る操作なので、アイコンに文字を添える（07 の U-4）。
        「取り消して振り直させる」と「もう1回振らせる」は見分けが要るので、形の違うアイコンにする（04 の 2.1）
      -->
      <section v-if="isHost && !solo && !lobby" class="controls">
        <template v-if="turn !== null">
          <button type="button" @click="perform(() => actions.skipTurn())">
            <SkipForward />{{ i18n.t('turn.skip') }}
          </button>
          <button type="button" class="reroll" @click="requestReroll">
            <Undo2 />{{ i18n.t('turn.reroll') }}
          </button>
          <button
            type="button"
            class="extra-roll"
            @click="requestRoll(() => actions.grantExtraRoll())"
          >
            <Plus />{{ i18n.t('turn.extraRoll') }}
          </button>
          <button type="button" @click="perform(() => actions.revertTurn())">
            <StepBack />{{ i18n.t('turn.revert') }}
          </button>
        </template>
        <button type="button" @click="endGame"><Flag />{{ i18n.t('room.endGame') }}</button>
      </section>

      <!-- プレイヤー一覧（UC-06） -->
      <section v-if="!solo" class="players">
        <ul :class="{ sorting: draggingId !== null }">
          <!-- 状態はアイコンと色で示し、色だけに頼らず形も変える（07 の U-2）。読み上げ用の名前も付ける -->
          <li
            v-for="(player, index) in room.players"
            :key="player.playerId"
            :style="sorting.rowStyle(index)"
            :class="{
              dragging: draggingId === player.playerId,
              current: turn?.currentPlayerId === player.playerId,
              offline: presenceOf(player.deviceId) === 'offline',
            }"
          >
            <!-- 並び替えのつまみ（07 の U-1） -->
            <IconButton
              v-if="canReorder"
              class="reorder"
              :label="i18n.t('room.reorder', { name: player.name })"
              @pointerdown="sorting.start($event, player.playerId)"
              @pointermove="sorting.move"
              @pointerup="sorting.end"
              @pointercancel="sorting.cancel"
              @keydown="sorting.onKeydown($event, player.playerId)"
            >
              <GripVertical />
            </IconButton>
            <!-- 手番: 矢印と、行のハイライト -->
            <span class="marker">
              <ChevronRight
                v-if="turn?.currentPlayerId === player.playerId"
                role="img"
                :aria-label="i18n.t('room.currentTurn')"
              />
            </span>
            <!-- 在室状態: オンラインは塗った丸、オフラインは斜線の入った丸 -->
            <span
              class="presence"
              :class="presenceOf(player.deviceId)"
              role="img"
              :aria-label="i18n.t(`room.${presenceOf(player.deviceId)}`)"
              :title="i18n.t(`room.${presenceOf(player.deviceId)}`)"
            >
              <CircleOff v-if="presenceOf(player.deviceId) === 'offline'" />
              <Circle v-else />
            </span>
            <NameForm
              v-if="renaming === player.playerId"
              :initial="player.name"
              :label="i18n.t('room.renameLabel')"
              cancellable
              @save="(name: string) => renamePlayer(player.playerId, name)"
              @cancel="renaming = null"
            />
            <span v-else class="name">{{ player.name }}</span>
            <IconButton
              v-if="player.deviceId === deviceId && renaming !== player.playerId"
              class="rename"
              :label="i18n.t('room.rename')"
              @click="renaming = player.playerId"
            >
              <Pencil />
            </IconButton>
            <!-- ホストは王冠、この端末のプレイヤーは端末の印 -->
            <span
              v-if="player.deviceId === room.hostDeviceId"
              class="badge-icon host"
              role="img"
              :aria-label="i18n.t('room.host')"
              :title="i18n.t('room.host')"
            >
              <Crown />
            </span>
            <span
              v-if="player.deviceId === deviceId"
              class="badge-icon you"
              role="img"
              :aria-label="i18n.t('room.you')"
              :title="i18n.t('room.you')"
            >
              <Smartphone />
            </span>
            <button
              v-if="lobby && player.deviceId === deviceId && !player.isPrimary"
              type="button"
              class="small"
              @click="perform(() => actions.removePlayer(player.playerId))"
            >
              <UserMinus />{{ i18n.t('room.removePlayer') }}
            </button>
            <button
              v-if="isHost && player.isPrimary && player.deviceId !== room.hostDeviceId"
              type="button"
              class="small danger"
              @click="kick(player.deviceId, player.name)"
            >
              <UserX />{{ i18n.t('room.kick') }}
            </button>
          </li>
        </ul>
        <button v-if="lobby" type="button" @click="perform(() => actions.addPlayer())">
          <UserPlus />{{ i18n.t('room.addPlayer') }}
        </button>
      </section>
    </BottomSheet>
    <BottomSheet
      :open="sheet === 'history'"
      :title="i18n.t('history.title')"
      :error="error"
      docked
      @close="emit('closeSheet')"
    >
      <template #header>
        <button
          v-if="reviewing !== null && sheet === 'history'"
          type="button"
          class="small end-review"
          @click="endReview"
        >
          <CircleStop />{{ i18n.t('roll.endReview') }}
        </button>
      </template>
      <!-- ゲームを終えるまで、統計も履歴も隠す（R-27）。いま振ったロールの演出と合計は、上で見せる -->
      <p v-if="historyHidden" class="history-hidden muted">
        {{ i18n.t('history.hiddenUntilEnd') }}
      </p>
      <HistoryList
        v-else-if="view.history !== null"
        :history="view.history"
        :current-names="currentNames"
        :hidden-roll-id="rollingRecord?.rollId ?? null"
        :reviewable="view.reviewable"
        :can-review="canReview"
        :reviewing-roll-id="reviewing?.rollId ?? null"
        @review="startReview"
      >
        <template #actions>
          <button
            type="button"
            class="small open-stats"
            aria-haspopup="dialog"
            @click="statsOpen = true"
          >
            <ChartColumn />{{ i18n.t('stats.open') }}
          </button>
          <button
            v-if="isHost"
            type="button"
            class="small danger reset-history"
            @click="resetHistory"
          >
            <Trash />{{ i18n.t('history.reset') }}
          </button>
        </template>
      </HistoryList>
      <button
        v-if="isHost && historyHidden"
        type="button"
        class="small danger reset-history"
        @click="resetHistory"
      >
        <Trash />{{ i18n.t('history.reset') }}
      </button>
    </BottomSheet>
    <StatsDialog
      v-if="statsOpen && view.history !== null"
      :history="view.history"
      :dice-count="room.diceSettings.diceCount"
      :hidden-roll-id="rollingRecord?.rollId ?? null"
      @close="statsOpen = false"
    />
  </div>
</template>

<style scoped>
/* ルームの状態の行。項目の間にすき間を空け、狭ければ折り返す */
.status {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  align-items: center;
  margin: 0;
}

.status .phase,
.status .current-turn {
  font-weight: bold;
}

.status .connection,
.status .outcome-method {
  color: var(--muted);
}

/* 電波の本数（3本）。測っていない・切れているときは、点線の枠だけにして形でも分かるようにする */
.signal {
  display: inline-flex;
  gap: 2px;
  align-items: flex-end;
  height: 12px;
  margin-right: 4px;
  vertical-align: -1px;
}

.signal span {
  width: 4px;
  border: 1px solid var(--muted);
  border-radius: 1px;
}

.signal span:nth-child(1) {
  height: 5px;
}

.signal span:nth-child(2) {
  height: 8px;
}

.signal span:nth-child(3) {
  height: 11px;
}

.signal span.on {
  background: var(--fg);
  border-color: var(--fg);
}

.signal[data-quality='unknown'] span,
.signal[data-quality='0'] span {
  border-style: dotted;
}

.room-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* 設定は、名前を左、選ぶものを右にそろえる */
.settings,
.bag-params {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.settings label {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}

.with-help {
  display: flex;
  align-items: center;
}

.with-help select {
  margin-left: auto;
}

.outcome-help-button {
  color: var(--muted);
  border: none;
}

.settings input {
  width: 6em;
}

.history-hidden + .reset-history {
  align-self: flex-start;
}

.players ul {
  margin: 0 0 8px;
  padding: 0;
  list-style: none;
}

.players li {
  display: flex;
  gap: 8px;
  align-items: center;
  min-height: 44px;
  padding: 0 4px;
  border-bottom: 1px solid var(--line);
}

/* 手番の行は、矢印に加えて太字と薄い地の色で目立たせる */
.players li.current {
  font-weight: bold;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

/* つまみは、触ったときにスクロールではなくドラッグにする */
.players .reorder {
  flex: none;
  color: var(--muted);
  cursor: grab;
  border: none;
  touch-action: none;
  user-select: none;
  -webkit-touch-callout: none;
}

.players ul.sorting {
  user-select: none;
}

.players ul.sorting li:not(.dragging) {
  transition: transform 150ms ease-out;
}

.players li.dragging {
  position: relative;
  z-index: 1;
  background: var(--bg);
  box-shadow: 0 2px 8px rgb(0 0 0 / 30%);
}

.players li.dragging .reorder {
  cursor: grabbing;
}

@media (prefers-reduced-motion: reduce) {
  .players ul.sorting li:not(.dragging) {
    transition: none;
  }
}

.players li.offline .name {
  color: var(--muted);
}

.presence,
.badge-icon {
  display: inline-flex;
  flex: none;
}

.presence svg.lucide {
  width: 0.75em;
  height: 0.75em;
}

.presence.online {
  color: var(--ok);
}

.presence.online svg {
  fill: currentColor;
}

.presence.offline {
  color: var(--warn);
}

.badge-icon {
  color: var(--muted);
}

.marker {
  display: inline-flex;
  flex: none;
  width: 1.25em;
}

.name {
  flex: 1;
}

/* ダイスの最小の高さより縮めない（下に並ぶ履歴に重ならないように） */
.roll {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
}

.roll-controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* ダイスの表示領域の下端に重ねる（出ても下のボタンが動かない）。カメラを回すドラッグは妨げない */
.pending-roll {
  position: absolute;
  inset: auto 8px 12px;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.pending-roll span {
  display: inline-flex;
  gap: 8px;
  align-items: center;
  padding: 8px 16px;
  font-size: 1.25rem;
  font-weight: bold;
  color: #fff;
  background: #1d4ed8;
  border-radius: 999px;
  box-shadow: 0 2px 8px rgb(0 0 0 / 40%);
}

.pending-roll .reroll {
  background: #b91c1c;
}

.main-actions {
  display: flex;
  gap: 8px;
}

.main-actions button {
  flex: 1;
  min-height: 56px;
}

.reviewing {
  margin: 0;
  text-align: center;
}

.last-roll {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: center;
  justify-content: center;
  /* 結果が出る前から場所を取っておき、出たときに下のボタンが動かないようにする */
  min-height: 40px;
}

/* 目の絵と、転がり中のダイスの絵は、文字の大きさ（1em）にそろえる */
.last-roll .faces {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: center;
  font-size: 2em;
}

.last-roll .faces.many {
  font-size: 1.4em;
}

.last-roll .faces svg.lucide {
  width: 1em;
  height: 1em;
}

.last-roll .sum {
  font-size: 1.5em;
  font-weight: bold;
}
</style>
