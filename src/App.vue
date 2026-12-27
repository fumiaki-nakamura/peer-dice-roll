<script setup lang="ts">
import {
  History as HistoryIcon,
  DoorClosed,
  DoorOpen,
  Download,
  LogIn,
  LogOut,
  Pencil,
  RefreshCw,
  ScanQrCode,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Users,
  Volume2,
  VolumeX,
} from '@lucide/vue'
import { type Component, computed, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Invitation } from './application/invitation'
import type { Locale, RenderQuality } from './application/ports/Storage'
import { TransportError } from './application/ports/Transport'
import { DomainError } from './domain/shared/DomainError'
import BottomSheet from './ui/components/BottomSheet.vue'
import CreditsDialog from './ui/components/CreditsDialog.vue'
import ErrorToast from './ui/components/ErrorToast.vue'
import IconButton from './ui/components/IconButton.vue'
import InstallGuideDialog from './ui/components/InstallGuideDialog.vue'
import InvitePanel from './ui/components/InvitePanel.vue'
import NameForm from './ui/components/NameForm.vue'
import QrScanDialog from './ui/components/QrScanDialog.vue'
import RoomPanel from './ui/components/RoomPanel.vue'
import PreferencesPanel from './ui/components/PreferencesPanel.vue'
import { roomActions } from './ui/composables/roomActions'
import { useMode, useRoomView } from './ui/composables/useRoom'
import { useUiServices } from './ui/context'
import { ensureMessages, resolveLocale } from './ui/i18n'
import { errorMessage } from './ui/messages'
import type { SheetName } from './ui/sheet'

/** アプリの画面。 */
const { context, sound, stage, estimatedQuality, qrScanner, updates, network, installer } =
  useUiServices()
const i18n = useI18n()
const mode = useMode(context)
const view = useRoomView(mode)

const preferences = shallowRef(context.preferences.load())
const editingName = ref(preferences.value.playerName === '')
const busy = ref(false)
/** 操作が失敗した理由。`id` は知らせるたびに変え、同じ文言でも出し直す。 */
const error = ref<{ readonly id: number; readonly message: string } | null>(null)
let lastErrorId = 0
function showError(message: string | null): void {
  error.value = message === null ? null : { id: ++lastErrorId, message }
}
const joinUrl = ref('')
/** 開いているシート（07 の U-9）。 */
const sheet = ref<SheetName | null>(null)
const closeSheet = (): void => {
  sheet.value = null
}
/** 下のタブ。今できることだけを並べる。 */
const tabs = computed(() => {
  const room = view.value.room
  const host = mode.value.kind !== 'guest'
  return [
    { name: 'room', icon: DoorOpen, shown: true },
    {
      name: 'dice',
      icon: SlidersHorizontal,
      // 設定を変えられるのは、ゲーム開始前とソロだけ（R-25）
      shown: host && room !== null && (room.solo || room.phase === 'lobby'),
    },
    { name: 'players', icon: Users, shown: room !== null && !room.solo },
    { name: 'history', icon: HistoryIcon, shown: room !== null },
  ].filter((tab) => tab.shown) as readonly {
    name: Exclude<SheetName, 'preferences'>
    icon: Component
  }[]
})
// 参加した・ソロに戻った・ゲームが始まったなど、画面が切り替わったら、開いていたシートを閉じる。
// ルームを開いたときは、続けて招待を渡すので、ルームのシートは開いたままにする
watch([() => mode.value.kind, () => view.value.room?.phase], ([kind, phase]) => {
  if (!(kind === 'host' && phase === 'lobby' && sheet.value === 'room')) {
    closeSheet()
  }
})
/** 招待の QR コードを読んでいる間。 */
const scanning = ref(false)
/** 新しい版が反映を待っているか（PWA の更新。07 の 4.5）。 */
const updateAvailable = ref(updates.available)
onScopeDispose(updates.subscribe(() => (updateAvailable.value = updates.available)))
/** ネットにつながっているか。ルームの作成と参加にはシグナリングが要る（07 の 4.5）。 */
const online = ref(network.online)
onScopeDispose(network.subscribe(() => (online.value = network.online)))
/** ルームを開く・参加するを押せないか（つないでいる途中・オフライン）。 */
const entryDisabled = computed(() => busy.value || !online.value)
/** 版が違うと断られて、新しい版を確かめて読み込み直しているところ。 */
const refreshing = ref(false)
/** ホーム画面への追加の案内のしかた（07 の 4.5）。 */
const installGuide = ref(installer.guide)
onScopeDispose(installer.subscribe(() => (installGuide.value = installer.guide)))
const showingInstallGuide = ref(false)
const showingCredits = ref(false)

/** インストールのアイコン。出せるならブラウザの画面を出し、iOS なら手順を案内する。 */
async function install(): Promise<void> {
  if (installGuide.value === 'prompt') {
    await installer.prompt()
  } else {
    showingInstallGuide.value = true
  }
}

const inviteUrl = computed(() =>
  mode.value.kind === 'host' ? mode.value.session.inviteUrl() : null,
)
const guestStatus = computed(() => view.value.guestStatus)
// 版が違うと参加を断られたら、新しい版を確かめて読み込み直す（07 の 4.5）。読み込み直したばかりなら、理由を出すだけ
watch(guestStatus, async (status) => {
  const mismatch =
    status?.kind === 'ended' &&
    (status.rejectCode === 'PROTOCOL_MISMATCH' || status.rejectCode === 'FORMAT_MISMATCH')
  if (!mismatch) {
    refreshing.value = false
    return
  }
  refreshing.value = true
  refreshing.value = await updates.refresh()
})
/** 更新してよいか。ゲーム中は再読み込みで遊んでいる最中に切れるので、ソロかゲーム開始前だけ（07 の 4.5）。 */
const canUpdate = computed(() => mode.value.kind === 'solo' || view.value.room?.phase === 'lobby')
/** 使う描画の品質。選んでいなければ、端末の性能の手がかりから推定したもの（09 の描画の品質の設定）。 */
const renderQuality = computed(() => preferences.value.renderQuality ?? estimatedQuality)

/** 招待を開いたが、名前をまだ入れていなかったときの招待（名前を入れたら参加する。UC-01・UC-05）。 */
type PendingInvite = { readonly invitation: Invitation; readonly link: string }
const pendingInvite = ref<PendingInvite | null>(null)

/** 名前を聞いてから、招待のルームに参加する。参加できなければソロを始め、招待を参加の欄に残してやり直せるようにする。 */
async function joinInvitation(invite: PendingInvite): Promise<void> {
  await attempt(async () => {
    try {
      await context.joinRoom(invite.invitation)
    } catch (caught) {
      context.startSolo()
      joinUrl.value = invite.link
      throw caught
    }
  })
}

/** 名前を聞いている途中で、招待のルームに参加しないことにした。ソロで使う。 */
function declineInvitation(): void {
  pendingInvite.value = null
  context.startSolo()
}

async function saveName(name: string): Promise<void> {
  context.preferences.save({ ...preferences.value, playerName: name })
  preferences.value = context.preferences.load()
  editingName.value = false

  const invite = pendingInvite.value
  if (invite !== null) {
    pendingInvite.value = null
    await joinInvitation(invite)
    return
  }

  // ソロは保存から続くので、主プレイヤーの名前も変える（ルームでは、入ったときの名前のまま）
  const current = mode.value
  const primary = view.value.room?.players.find(
    (player) => player.deviceId === preferences.value.deviceId && player.isPrimary,
  )
  if (current.kind === 'solo' && primary !== undefined && primary.name !== name.trim()) {
    const result = await roomActions(current).rename(primary.playerId, name)
    if (!result.ok) {
      showError(errorMessage(i18n, result.code))
    }
  }
}

/** 効果音の ON/OFF を切り替えて、端末設定に保存する（UC-20）。 */
function toggleSound(): void {
  const soundEnabled = !preferences.value.soundEnabled
  context.preferences.save({ ...preferences.value, soundEnabled })
  preferences.value = context.preferences.load()
  sound.setEnabled(soundEnabled)
}

/** ブラウザの言語から決めた言語（言語を選んでいないときに使う）。 */
const browserLocale = resolveLocale(null, navigator.languages)

/** 最後に選んだ言語（読み込みが前後しても、最後に選んだ言語にするため）。 */
let requestedLocale: Locale | null = null

/**
 * 表示の言語を選び、端末設定に保存して、切り替える（UC-42）。`null` はブラウザの言語に従う。
 * まだ読み込んでいない言語なら、読み込んでから切り替える（07 の 4.6）。
 */
async function changeLocale(choice: Locale | null): Promise<void> {
  context.preferences.save({ ...preferences.value, locale: choice })
  preferences.value = context.preferences.load()
  const locale = resolveLocale(choice, navigator.languages)
  requestedLocale = locale
  try {
    await ensureMessages(i18n, locale)
  } catch (caught) {
    console.debug('[p2pdice] 言語の文言を読み込めなかった', caught)
    showError(i18n.t('preferences.languageLoadFailed'))
    return
  }
  // 読み込んでいる間に別の言語を選んでいたら、前の選択では切り替えない
  if (requestedLocale === locale) {
    i18n.locale.value = locale
    document.documentElement.lang = locale
  }
}

/** 描画の品質を選び、端末設定に保存する。`null` は自動（起動のたびに推定する）。 */
function changeRenderQuality(choice: RenderQuality | null): void {
  context.preferences.save({ ...preferences.value, renderQuality: choice })
  preferences.value = context.preferences.load()
  stage.setQuality(renderQuality.value)
}

/** 時間のかかる操作（接続など）を実行し、失敗したら理由を表示する。 */
async function attempt(task: () => Promise<unknown>): Promise<void> {
  busy.value = true
  showError(null)
  try {
    await task()
  } catch (caught) {
    showError(errorMessage(i18n, codeOf(caught)))
  } finally {
    busy.value = false
  }
}

function codeOf(caught: unknown): string {
  if (caught instanceof DomainError) {
    return caught.code
  }
  if (caught instanceof TransportError) {
    return caught.code === 'rejected' && caught.rejectCode !== null
      ? caught.rejectCode
      : 'connectFailed'
  }
  console.error(caught)

  return 'connectFailed'
}

function openRoom(): void {
  if (preferences.value.playerName === '') {
    showError(i18n.t('name.required'))
    return
  }
  void attempt(() => context.openRoom())
}

function join(): void {
  const invitation = Invitation.fromUrl(joinUrl.value.trim())
  if (invitation === null) {
    showError(i18n.t('room.invalidInvitation'))
    return
  }
  if (preferences.value.playerName === '') {
    showError(i18n.t('name.required'))
    return
  }
  void attempt(() => context.joinRoom(invitation))
}

/** 読み取った QR が招待か。招待でない QR は無視して読み続ける。 */
function isInvitation(text: string): boolean {
  return Invitation.fromUrl(text) !== null
}

/** QR で読み取った招待で参加する（UC-05）。 */
function joinScanned(url: string): void {
  scanning.value = false
  joinUrl.value = url
  join()
}

function closeRoom(): void {
  if (window.confirm(i18n.t('room.closeConfirm'))) {
    context.returnToSolo()
  }
}

async function leave(): Promise<void> {
  const result = await roomActions(mode.value).leave()
  if (result.ok) {
    context.returnToSolo()
  } else {
    showError(errorMessage(i18n, result.code))
  }
}

onMounted(() => {
  // 招待のパラメータは、読み込んだらアドレスバーから消す（04 の 1.2。保存した招待で続ける）
  const url = window.location.href
  const invitation = Invitation.fromUrl(url)
  if (invitation !== null) {
    window.history.replaceState(null, '', Invitation.withoutInvitation(url))
  }
  void attempt(async () => {
    try {
      const plan = await context.start(url)
      // 名前をまだ入れていなければ、名前を聞いてから参加する（UC-01）
      if (plan.kind === 'askName') {
        pendingInvite.value = { invitation: plan.invitation, link: url }
        editingName.value = true
      }
    } catch (caught) {
      // 参加できなかったら、招待を参加の欄に残して押し直せるようにする（アドレスバーからは消しているため）
      if (invitation !== null) {
        joinUrl.value = url
      }
      throw caught
    }
  })
})
</script>

<template>
  <main class="app">
    <header>
      <h1>{{ i18n.t('app.title') }}</h1>
      <span class="badge">{{ i18n.t(`mode.${mode.kind}`) }}</span>
      <!-- 意味が広く通じるので、アイコンだけで示す（U-1） -->
      <IconButton
        class="sound-toggle"
        :label="i18n.t('sound.label')"
        :aria-pressed="preferences.soundEnabled"
        @click="toggleSound"
      >
        <Volume2 v-if="preferences.soundEnabled" />
        <VolumeX v-else />
      </IconButton>
      <IconButton
        v-if="updateAvailable && canUpdate"
        class="update"
        :label="i18n.t('app.update')"
        @click="updates.apply()"
      >
        <RefreshCw />
      </IconButton>
      <IconButton
        class="preferences-toggle"
        :label="i18n.t('preferences.title')"
        :aria-expanded="sheet === 'preferences'"
        @click="sheet = 'preferences'"
      >
        <Settings />
      </IconButton>
    </header>

    <InstallGuideDialog v-if="showingInstallGuide" @close="showingInstallGuide = false" />

    <!-- 招待を開いたが、名前をまだ入れていない。名前を入れたら参加する（UC-01・UC-05） -->
    <section v-if="pendingInvite !== null" class="name">
      <p class="pending-invite" role="status">{{ i18n.t('name.forInvitation') }}</p>
      <NameForm
        v-if="editingName"
        :initial="preferences.playerName"
        cancellable
        :cancel-label="i18n.t('name.declineInvitation')"
        @save="saveName"
        @cancel="declineInvitation"
      />
    </section>

    <!-- ルームを開き直すときは、前の登録が消えるまで待つことがある（06 の 4。最大60秒） -->
    <p v-if="busy && sheet !== 'room'" class="muted busy" role="status">
      {{ i18n.t('room.connecting') }}
    </p>

    <QrScanDialog
      v-if="scanning"
      :accept="isInvitation"
      @result="joinScanned"
      @close="scanning = false"
    />

    <RoomPanel
      v-if="pendingInvite === null"
      :mode="mode"
      :view="view"
      :device-id="preferences.deviceId"
      :render-quality="renderQuality"
      :sheet="sheet"
      @close-sheet="closeSheet"
      @error="showError"
    />

    <!-- 下のタブ。ときどき使う操作を、シートで開く（07 の U-9）。履歴は画面を覆わないので、その間は隠して場所を空ける -->
    <nav
      v-if="pendingInvite === null"
      v-show="sheet !== 'history'"
      class="tabs"
      :aria-label="i18n.t('tabs.label')"
    >
      <button
        v-for="tab in tabs"
        :key="tab.name"
        type="button"
        :class="`tab tab-${tab.name}`"
        aria-haspopup="dialog"
        :aria-expanded="sheet === tab.name"
        @click="sheet = tab.name"
      >
        <component :is="tab.icon" />{{ i18n.t(`tabs.${tab.name}`) }}
      </button>
    </nav>

    <!-- ルーム: 名前、ルームを開く・参加する、招待、退出 -->
    <BottomSheet
      v-if="pendingInvite === null"
      :open="sheet === 'room'"
      :title="i18n.t('tabs.room')"
      @close="closeSheet"
    >
      <p v-if="busy" class="muted busy" role="status">{{ i18n.t('room.connecting') }}</p>
      <section class="name">
        <NameForm v-if="editingName" :initial="preferences.playerName" @save="saveName" />
        <p v-else>
          {{ i18n.t('name.label') }}: <strong>{{ preferences.playerName }}</strong>
          <IconButton class="edit-name" :label="i18n.t('room.rename')" @click="editingName = true">
            <Pencil />
          </IconButton>
        </p>
      </section>

      <!-- ソロ: ルームを開く・参加する。通信の機能がないブラウザでは出さない（07 の 4.4） -->
      <section v-if="mode.kind === 'solo' && context.canConnect" class="entry">
        <!-- 意味を取り違えると困る操作は、アイコンに文字を添える（U-4） -->
        <button type="button" class="open-room" :disabled="entryDisabled" @click="openRoom">
          <DoorOpen />{{ i18n.t('room.open') }}
        </button>
        <form class="join" @submit.prevent="join">
          <input v-model="joinUrl" type="url" :placeholder="i18n.t('room.joinPlaceholder')" />
          <button type="submit" :disabled="entryDisabled">
            <LogIn />{{ i18n.t('room.join') }}
          </button>
          <IconButton
            v-if="qrScanner.available"
            class="scan-qr"
            :label="i18n.t('room.scanQr')"
            :disabled="entryDisabled"
            @click="scanning = true"
          >
            <ScanQrCode />
          </IconButton>
        </form>
        <p v-if="!online" class="offline muted" role="status">
          {{ i18n.t('room.offlineNotice') }}
        </p>
      </section>
      <p v-if="mode.kind === 'solo' && !context.canConnect" class="unsupported" role="status">
        {{ i18n.t('room.unsupported') }}
      </p>

      <!-- ホスト: 招待（UC-04）とルームを閉じる（UC-25） -->
      <section v-if="mode.kind === 'host'" class="invite">
        <InvitePanel v-if="inviteUrl !== null" :invite-url="inviteUrl" />
        <button type="button" class="danger" @click="closeRoom">
          <DoorClosed />{{ i18n.t('room.close') }}
        </button>
      </section>

      <!-- ゲスト: 退出はゲーム開始前だけ（R-20） -->
      <section
        v-if="
          mode.kind === 'guest' && guestStatus?.kind === 'joined' && view.room?.phase === 'lobby'
        "
        class="guest-actions"
      >
        <button type="button" @click="leave"><LogOut />{{ i18n.t('room.leave') }}</button>
      </section>
    </BottomSheet>

    <!-- 端末の設定。めったに使わないもの（ホーム画面への追加・クレジット）もここにまとめる -->
    <BottomSheet
      :open="sheet === 'preferences'"
      :title="i18n.t('preferences.title')"
      @close="closeSheet"
    >
      <PreferencesPanel
        :locale="preferences.locale"
        :browser-locale="browserLocale"
        :render-quality="preferences.renderQuality"
        :estimated-quality="estimatedQuality"
        @change-locale="changeLocale"
        @change-render-quality="changeRenderQuality"
      />
      <div class="more">
        <button v-if="installGuide !== 'none'" type="button" class="install" @click="install">
          <Download />{{ i18n.t('install.label') }}
        </button>
        <button type="button" class="credits-toggle" @click="showingCredits = true">
          {{ i18n.t('credits.title') }}
        </button>
      </div>
    </BottomSheet>

    <!-- ホスト接続待ち（04 の 1.1）とゲストの終わり -->
    <div
      v-if="mode.kind === 'guest' && guestStatus !== null && guestStatus.kind !== 'joined'"
      class="overlay"
      role="dialog"
    >
      <div class="dialog">
        <template v-if="guestStatus.kind === 'ended'">
          <p>{{ i18n.t(`guest.ended.${guestStatus.reason}`) }}</p>
          <p v-if="refreshing" role="status">{{ i18n.t('app.refreshing') }}</p>
          <p v-else-if="guestStatus.rejectCode !== null">
            {{ errorMessage(i18n, guestStatus.rejectCode) }}
          </p>
          <button type="button" @click="context.returnToSolo()">
            <LogOut />{{ i18n.t('guest.backToSolo') }}
          </button>
        </template>
        <template v-else>
          <p>
            {{
              i18n.t(
                guestStatus.kind === 'awaitingHost' ? 'guest.awaitingHost' : 'guest.connecting',
              )
            }}
          </p>
          <button type="button" @click="context.returnToSolo()">
            <LogOut />{{ i18n.t('room.leave') }}
          </button>
        </template>
      </div>
    </div>

    <!-- 操作が失敗した理由（07 の U-10）。画面の高さを使わないよう、重ねて出す -->
    <ErrorToast
      v-if="error !== null"
      :key="error.id"
      :message="error.message"
      @close="showError(null)"
    />

    <CreditsDialog v-if="showingCredits" @close="showingCredits = false" />

    <!--
      画面は縦向きだけ（07 の U-8）。スマホを横にしたら、縦向きに戻すよう促す絵を全体に重ねる。
      ブラウザ（特に iOS の Safari）は向きを固定できないので、表示で促す。出し分けは CSS だけで行う
    -->
    <div class="rotate-prompt">
      <Smartphone />
      <p>{{ i18n.t('app.rotate') }}</p>
    </div>
  </main>
</template>

<style>
:root {
  --bg: #fafaf7;
  --fg: #1f2328;
  --muted: #6b7280;
  --line: #e5e7eb;
  --accent: #2563eb;
  --ok: #15803d;
  --warn: #b45309;
  --danger: #b91c1c;

  color-scheme: light dark;
  font-family:
    system-ui,
    -apple-system,
    'Hiragino Sans',
    'Noto Sans JP',
    sans-serif;
  line-height: 1.5;
  color: var(--fg);
  background: var(--bg);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111418;
    --fg: #e6e8eb;
    --muted: #9aa3ad;
    --line: #2a2f36;
    --accent: #60a5fa;
    --ok: #4ade80;
    --warn: #f59e0b;
    --danger: #f87171;
  }
}

body {
  margin: 0;
}

/* 画面は縦向きだけ（U-8）。PC ではスマホの幅の領域を中央に置く */
.app {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 480px;
  /* ダイスと「振る」を、いつも1画面に収める。ごく低い画面でだけスクロールする */
  height: 100dvh;
  margin: 0 auto;
  padding: calc(8px + env(safe-area-inset-top)) 12px calc(4px + env(safe-area-inset-bottom));
  overflow-y: auto;
}

/* 下のタブ。アイコンの下に文字を置く */
.tabs {
  display: flex;
  flex: none;
}

.tabs button {
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  min-height: 52px;
  padding: 0 4px;
  font-size: 0.75rem;
  color: var(--muted);
  border: none;
}

.tabs svg.lucide {
  width: 22px;
  height: 22px;
}

@media (hover: hover) {
  .tabs button:hover {
    color: var(--fg);
  }
}

.more {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.name p {
  margin: 0;
}

/*
 * 横にしたスマホ（横長で、高さが低く、指で操作する画面）だけに、縦向きに戻す案内を重ねる（U-8）。
 * PC の横長の画面や、横にしたタブレットには出さない（スマホの幅の縦長の領域を中央に置いて使う）
 */
.rotate-prompt {
  display: none;
}

@media (orientation: landscape) and (max-height: 500px) and (pointer: coarse) {
  .rotate-prompt {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-items: center;
    justify-content: center;
    color: var(--fg);
    background: var(--bg);
  }
}

.rotate-prompt p {
  margin: 0;
}

/* 横から縦へ回す動きで、何をすればよいかを示す */
.rotate-prompt svg.lucide {
  width: 64px;
  height: 64px;
  animation: rotate-to-portrait 2.4s ease-in-out infinite;
}

@keyframes rotate-to-portrait {
  0%,
  25% {
    transform: rotate(-90deg);
  }

  60%,
  100% {
    transform: rotate(0deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .rotate-prompt svg.lucide {
    animation: none;
  }
}

header {
  display: flex;
  gap: 8px;
  align-items: center;
}

h1 {
  margin: 0;
  font-size: 1.4rem;
}

h2 {
  margin: 0 0 8px;
  font-size: 1.1rem;
}

.badge {
  padding: 2px 8px;
  font-size: 0.8rem;
  border: 1px solid var(--line);
  border-radius: 999px;
}

/* タップの領域は 44px 以上（U-6） */
button,
input,
select {
  box-sizing: border-box;
  min-height: 44px;
  padding: 0 12px;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 8px;
}

/* 文字のボタンにアイコンを添えるとき（U-4）は、アイコンと文字を横に並べる */
button {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

button:disabled {
  cursor: default;
  opacity: 0.5;
}

button.primary {
  font-size: 1.2rem;
  font-weight: bold;
  color: #fff;
  background: var(--accent);
  border-color: var(--accent);
}

button.danger {
  color: var(--danger);
}

button.small {
  min-height: 32px;
  padding: 0 8px;
  font-size: 0.85rem;
}

/* アイコン（Lucide。U-7）。文字の大きさに合わせる */
svg.lucide {
  flex: none;
  width: 1.25em;
  height: 1.25em;
  vertical-align: -0.25em;
}

/* アイコンだけのボタン（U-1） */
button.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  padding: 0;
  font-size: 1.2rem;
}

.sound-toggle {
  margin-left: auto;
}

.entry,
.join,
.invite,
.guest-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.join,
.open-room {
  flex: 1 0 100%;
}

.join input {
  flex: 1;
  min-width: 0;
}

.muted {
  color: var(--muted);
}

.error {
  margin: 0;
  color: var(--danger);
}

/* 通信の機能がないブラウザ（07 の 4.4）。エラーではないので、注意の色で出す */
.unsupported {
  margin: 0;
  color: var(--warn);
}

/* シート（z-index: 20）より手前に出す */
.overlay {
  position: fixed;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(0 0 0 / 50%);
}

.dialog {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 320px;
  padding: 24px;
  text-align: center;
  background: var(--bg);
  border-radius: 12px;
}

/* 閉じるのアイコン（U-1）。右上に置き、すぐ後の見出しなどと重ならないよう空ける */
.dialog > .close {
  position: absolute;
  top: 4px;
  right: 4px;
  border: none;
}

.dialog > .close + * {
  margin-right: 28px;
}
</style>
