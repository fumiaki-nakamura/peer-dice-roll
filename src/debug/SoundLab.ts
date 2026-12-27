import { type ComputedRef, type Ref, computed, reactive, shallowRef, watch } from 'vue'
import {
  COLLISION_SOUND_TUNING,
  type CollisionSound,
  type SoundPlayer,
  collisionSoundOf,
} from '../adapters/sound/collisionSound'
import type { TrajectoryCollision } from '../application/ports/Trajectory'

/*
 * 音の調整パネルの中身（デバッグ用）。`VITE_SOUND_LAB=true` のときだけ `main.ts` が読み込む。
 */

/** 調整できる値。スライダーで動かすものは、すべて数値にする。 */
export type SoundLabSettings = {
  mapping: 'legacy' | 'intended' | 'range'
  traySpin: boolean

  /** 音量と再生速度の幅。何で動くか（衝突の強さか回転）は `mapping` で決まる。 */
  gainLow: number
  gainHigh: number
  rateLow: number
  rateHigh: number
  curve: number
  fullImpact: number

  volume: number
  rateScale: number
  panWidth: number
  /** これより遅い衝突は鳴らさない。 */
  minImpact: number
  /** 同じダイスの音を、この間隔より詰めて鳴らさない。 */
  minIntervalMs: number

  impactScale: number
  floorCorrection: number
  wallCorrection: number
  dieCorrection: number
  spinScale: number
  spinOffset: number
  dieBoost: number
  minPlaybackRate: number
}

const TUNING = COLLISION_SOUND_TUNING
/** 旧実装の式、`1 + atan(…) * 0.2` と `atan(…)` の取り得る範囲。 */
const LEGACY_SPIN = [1 - 0.1 * Math.PI, 1 + 0.1 * Math.PI] as const
const LEGACY_IMPACT = [0, Math.PI / 2] as const

/** 式ごとの、元の幅。音量と再生速度は式によって動くものが違うので、式を変えたら幅も合わせて変える。 */
const RANGES: Readonly<
  Record<
    SoundLabSettings['mapping'],
    Pick<SoundLabSettings, 'gainLow' | 'gainHigh' | 'rateLow' | 'rateHigh'>
  >
> = {
  legacy: {
    gainLow: LEGACY_SPIN[0],
    gainHigh: LEGACY_SPIN[1],
    rateLow: LEGACY_IMPACT[0],
    rateHigh: LEGACY_IMPACT[1],
  },
  // 音量と再生速度の式が、`legacy` と入れ替わる
  intended: {
    gainLow: LEGACY_IMPACT[0],
    gainHigh: LEGACY_IMPACT[1],
    rateLow: LEGACY_SPIN[0],
    rateHigh: LEGACY_SPIN[1],
  },
  range: {
    gainLow: TUNING.range.gain[0],
    gainHigh: TUNING.range.gain[1],
    rateLow: TUNING.range.playbackRate[0],
    rateHigh: TUNING.range.playbackRate[1],
  },
}

/** 今のアプリの音（パネルを使わないときと同じ）。 */
export const DEFAULT_SETTINGS: Readonly<SoundLabSettings> = {
  mapping: TUNING.mapping,
  traySpin: TUNING.traySpin,

  ...RANGES[TUNING.mapping],
  curve: TUNING.curve,
  fullImpact: TUNING.fullImpact,

  volume: 1,
  rateScale: 1,
  panWidth: 1,
  minImpact: 0,
  // 軌跡を記録するときに、もう 30ms に間引いてある
  minIntervalMs: 30,

  impactScale: TUNING.impactScale,
  floorCorrection: TUNING.impactCorrection.floor,
  wallCorrection: TUNING.impactCorrection.wall,
  dieCorrection: TUNING.impactCorrection.die,
  spinScale: TUNING.spinScale,
  spinOffset: TUNING.spinOffset,
  dieBoost: TUNING.dieBoost,
  minPlaybackRate: TUNING.minPlaybackRate,
}

export type Preset = {
  readonly name: string
  readonly note: string
  readonly settings: Partial<SoundLabSettings>
}

/** 聴き比べの出発点。`DEFAULT_SETTINGS` から変えるところだけを書く。 */
export const PRESETS: readonly Preset[] = [
  { name: '今の音', note: '強く当たるほど大きく高い', settings: {} },
  {
    name: '旧版の再現',
    note: '旧実装で鳴っていた式・定位は中央',
    settings: {
      mapping: 'legacy',
      ...RANGES.legacy,
      curve: 1,
      traySpin: false,
      panWidth: 0,
      // 新版は重力が弱く、衝突が遅い（Q-60）。衝突の速さの中央値の比で補う
      floorCorrection: 1.4,
      wallCorrection: 1.2,
      dieCorrection: 1.2,
    },
  },
  {
    name: '旧版の式を直したもの',
    note: '12/25 より前の新版。強さ→音量、回転→高さ',
    settings: {
      mapping: 'intended',
      ...RANGES.intended,
      curve: 1,
    },
  },
]

/** 直近のロールで鳴らした音のまとめ。 */
export type RollSummary = {
  played: number
  skipped: number
  /** 再生速度と音量の合計（平均を出すため）。 */
  rateSum: number
  gainSum: number
}

export class SoundLab {
  readonly settings: SoundLabSettings
  /** 調整の出発点に選んだもの。値を変えても、選び直すまで変わらない。 */
  readonly preset: Ref<Preset>
  /** 出発点の値（つまみを1つずつ戻すとき、変えた値を見分けるとき）。 */
  readonly base: ComputedRef<SoundLabSettings>
  readonly summary: RollSummary = reactive({ played: 0, skipped: 0, rateSum: 0, gainSum: 0 })
  private readonly player: SoundPlayer
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'>
  private readonly key: string
  private readonly lastTimes = new Map<number, number>()
  private lastTimeMs = Number.POSITIVE_INFINITY

  constructor(params: {
    player: SoundPlayer
    storage: Pick<Storage, 'getItem' | 'setItem'>
    /** 保存のキーの接頭辞。 */
    prefix: string
  }) {
    this.player = params.player
    this.storage = params.storage
    // 前の形（`-sound-lab`）は、式と幅の組み合わせがずれているものがあるので読まない
    this.key = `${params.prefix}-sound-lab-2`
    const saved = this.load()
    this.preset = shallowRef(PRESETS.find(({ name }) => name === saved.preset) ?? PRESETS[0]!)
    this.settings = reactive({
      ...DEFAULT_SETTINGS,
      ...this.preset.value.settings,
      ...saved.settings,
    })
    this.base = computed(() => ({
      ...DEFAULT_SETTINGS,
      ...this.preset.value.settings,
      ...RANGES[this.settings.mapping],
    }))

    watch([this.preset, this.settings], () =>
      this.storage.setItem(
        this.key,
        JSON.stringify({ preset: this.preset.value.name, settings: this.settings }),
      ),
    )
  }

  /** 衝突の音を求める。鳴らさないなら `null`。`ThreeStagePlayer` が再生しながら呼ぶ。 */
  readonly soundOf = (collision: TrajectoryCollision, screenX: number): CollisionSound | null => {
    if (collision.timeMs < this.lastTimeMs) {
      // 時刻が戻ったら、次のロールが始まった
      this.lastTimes.clear()
      Object.assign(this.summary, { played: 0, skipped: 0, rateSum: 0, gainSum: 0 })
    }
    this.lastTimeMs = collision.timeMs

    const last = this.lastTimes.get(collision.dieIndex) ?? Number.NEGATIVE_INFINITY
    if (
      collision.impactVelocity < this.settings.minImpact ||
      collision.timeMs - last < this.settings.minIntervalMs
    ) {
      this.summary.skipped++
      return null
    }
    this.lastTimes.set(collision.dieIndex, collision.timeMs)
    const sound = this.compute(collision, screenX)
    this.summary.played++
    this.summary.rateSum += sound.playbackRate
    this.summary.gainSum += sound.gain

    return sound
  }

  /** 1回だけ試しに鳴らす。 */
  preview(target: TrajectoryCollision['target'], impactVelocity: number): void {
    this.player.play(this.sampleSoundOf(target, impactVelocity))
  }

  /** 試しに鳴らす音（パネルに数値も出す）。 */
  sampleSoundOf(target: TrajectoryCollision['target'], impactVelocity: number): CollisionSound {
    return this.compute({ timeMs: 0, dieIndex: 0, target, impactVelocity, angularVelocity: 60 }, 0)
  }

  /** 素材を、速さも音量も変えずに鳴らす。 */
  previewRaw(): void {
    this.player.play({ sample: 'dieToTray', gain: 1, playbackRate: 1, pan: 0 })
  }

  /** 出発点を選ぶ。調整した値は、すべて出発点の値に戻す。 */
  applyPreset(preset: Preset): void {
    this.preset.value = preset
    Object.assign(this.settings, DEFAULT_SETTINGS, preset.settings)
  }

  /** 式を変える。幅は、その式の元の幅にする。 */
  setMapping(mapping: SoundLabSettings['mapping']): void {
    Object.assign(this.settings, { mapping, ...RANGES[mapping] })
  }

  /** 既定から変えた値だけの JSON（調整した結果を伝えるため）。 */
  changesAsJson(): string {
    const changes = Object.entries(this.settings).filter(
      ([key, value]) => value !== DEFAULT_SETTINGS[key as keyof SoundLabSettings],
    )

    return JSON.stringify(Object.fromEntries(changes), null, 2)
  }

  private compute(collision: TrajectoryCollision, screenX: number): CollisionSound {
    const { settings } = this
    const sound = collisionSoundOf(collision, screenX, {
      mapping: settings.mapping,
      traySpin: settings.traySpin,
      range: {
        gain: [settings.gainLow, settings.gainHigh],
        playbackRate: [settings.rateLow, settings.rateHigh],
      },
      curve: settings.curve,
      fullImpact: settings.fullImpact,
      impactScale: settings.impactScale,
      impactCorrection: {
        floor: settings.floorCorrection,
        wall: settings.wallCorrection,
        die: settings.dieCorrection,
      },
      spinScale: settings.spinScale,
      spinOffset: settings.spinOffset,
      dieBoost: settings.dieBoost,
      minPlaybackRate: settings.minPlaybackRate,
    })

    return {
      ...sound,
      gain: sound.gain * settings.volume,
      playbackRate: sound.playbackRate * settings.rateScale,
      pan: sound.pan * settings.panWidth,
    }
  }

  /** 保存した設定のうち、今もある項目で、型の合うものだけを使う。 */
  private load(): { preset?: unknown; settings: Partial<SoundLabSettings> } {
    try {
      const saved = JSON.parse(this.storage.getItem(this.key) ?? '{}') as {
        preset?: unknown
        settings?: object
      }

      return {
        preset: saved.preset,
        settings: Object.fromEntries(
          Object.entries(saved.settings ?? {}).filter(
            ([key, value]) =>
              key in DEFAULT_SETTINGS &&
              typeof value === typeof DEFAULT_SETTINGS[key as keyof SoundLabSettings],
          ),
        ),
      }
    } catch {
      return { settings: {} }
    }
  }
}
