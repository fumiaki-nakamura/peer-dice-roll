import {
  Body,
  Box,
  type ContactEquation,
  ContactMaterial,
  Material,
  Plane,
  Quaternion,
  Vec3,
  World,
} from 'cannon-es'
import type { CollisionTarget, TrajectoryCollision } from '../../../application/ports/Trajectory'
import type { AnimationSeed } from '../../../domain/shared/AnimationSeed'
import type { DiceCount } from '../../../domain/shared/DiceCount'
import type { TrajectoryRecording } from '../../trajectory/TrajectoryCodec'
import { DIE_SIZE, TRAY, isInsideTray, topFaceOf } from '../../trajectory/geometry'
import type { RejectionReason } from '../simulationMessages'
import { XorShift32 } from './XorShift32'

/*
 * 物理シミュレーション（09 の1章）。ホストの Web Worker の中でだけ動かす（I-1）。
 * cannon-es を読み込んでよいのは、このディレクトリだけ。
 *
 * 演出シードから初期配置・初速・回転を決め、1/120 秒刻みで全ダイスが静止するまで進めて、
 * 記録のフレームレートに間引いた位置と姿勢、衝突イベントを記録する。事前選別に通らなければ捨てる。
 *
 * 物理のパラメータは旧実装の値を元に、演出の長さの平均が3秒くらいになるよう、
 * 重力と床の反発を調整した（Q-28・Q-60）。
 */

/** シミュレーションの刻み（Hz）。 */
export const STEP_RATE = 120

/** 事前選別と記録の設定。 */
export type SimulationParameters = {
  /** 記録のフレームレート（Hz）。`STEP_RATE` を割り切る値（30 か 60。PoC で決める）。 */
  readonly frameRate: number
  /** この時間のうちに全ダイスが静止しなければ捨てる（Q-28）。 */
  readonly maxDurationMs: number
  /** 静止までがこれより短ければ捨てる（ほとんど転がらない軌跡は、演出として好ましくない）。 */
  readonly minDurationMs: number
  /** 静止したときの上面の向きが、真上からこの角度より傾いていれば捨てる（出目がはっきりしない）。 */
  readonly maxTiltDegrees: number
}

/** 仮の値。PoC で実際の軌跡を見て決める。 */
export const DEFAULT_SIMULATION_PARAMETERS: SimulationParameters = Object.freeze({
  frameRate: 60,
  maxDurationMs: 10_000,
  minDurationMs: 500,
  maxTiltDegrees: 2,
})

/** 記録した軌跡。位置と姿勢は、ちょうどの長さの `Float32Array`（Worker から Transferable で渡せる）。 */
export type RecordedTrajectory = TrajectoryRecording & {
  readonly positions: Float32Array
  readonly rotations: Float32Array
}

export type SimulationOutcome =
  | { readonly kind: 'accepted'; readonly recording: RecordedTrajectory; readonly steps: number }
  | { readonly kind: 'rejected'; readonly reason: RejectionReason; readonly steps: number }

/** 実際の約5倍（ダイスの1辺 = 1 に対して、見栄えのよい速さにするため）。弱いほど演出が長くなる（Q-60）。 */
const GRAVITY = -50
/** 同じダイスの衝突イベントは、この間隔より詰めて記録しない（効果音が重ならないように）。 */
const COLLISION_INTERVAL_MS = 30

/** ダイス数ごとの、投げ入れる前の配置（ダイスの間隔を単位にした座標。旧実装の値）。 */
const INITIAL_LAYOUTS: Readonly<Record<number, readonly (readonly [number, number, number])[]>> = {
  1: [[0, 0, 0]],
  2: [
    [-1, 0, 0],
    [1, 0, 0],
  ],
  3: [
    [-1, -1, 0],
    [1, -1, 0],
    [0, 1, 0],
  ],
  4: [
    [-1, -1, 0],
    [1, -1, 0],
    [-1, 1, 0],
    [1, 1, 0],
  ],
  5: [
    [-1, -1, 1],
    [1, -1, 1],
    [-1, 1, 1],
    [1, 1, 1],
    [0, 0, -1],
  ],
  6: [
    [-1, -1, 1],
    [1, -1, 1],
    [-1, 1, 1],
    [1, 1, 1],
    [-1, 0, -1],
    [1, 0, -1],
  ],
  7: [
    [-1, -1, 1],
    [1, -1, 1],
    [-1, 1, 1],
    [1, 1, 1],
    [-1, -1, -1],
    [1, -1, -1],
    [0, 1, -1],
  ],
  8: [
    [-1, -1, 1],
    [1, -1, 1],
    [-1, 1, 1],
    [1, 1, 1],
    [-1, -1, -1],
    [1, -1, -1],
    [-1, 1, -1],
    [1, 1, -1],
  ],
  9: [
    [-2, -1, 1],
    [0, -1, 1],
    [2, -1, 1],
    [-1, 1, 1],
    [1, 1, 1],
    [-1, -1, -1],
    [1, -1, -1],
    [-1, 1, -1],
    [1, 1, -1],
  ],
  10: [
    [-2, -1, 1],
    [0, -1, 1],
    [2, -1, 1],
    [-2, 1, 1],
    [0, 1, 1],
    [2, 1, 1],
    [-1, -1, -1],
    [1, -1, -1],
    [-1, 1, -1],
    [1, 1, -1],
  ],
}
/** 配置の単位（√3/2 より少し大きい。回転したダイスどうしが重ならない間隔）。 */
const LAYOUT_SPACING = 0.86602541
/** 配置の中心。トレイの奥の上のほうから、手前に向かって投げる。 */
const LAYOUT_ORIGIN = new Vec3(0, TRAY.height - 2, 2 - TRAY.radius)

/** 演出シードとダイス数からシミュレーションし、記録した軌跡を返す。事前選別で捨てたら、その理由を返す。 */
export function simulateTrajectory(
  seed: AnimationSeed,
  diceCount: DiceCount,
  parameters: SimulationParameters = DEFAULT_SIMULATION_PARAMETERS,
): SimulationOutcome {
  const { frameRate, maxDurationMs, minDurationMs, maxTiltDegrees } = parameters
  if (!Number.isInteger(frameRate) || frameRate < 1 || STEP_RATE % frameRate !== 0) {
    throw new RangeError(`記録のフレームレートは ${STEP_RATE} を割り切る整数: ${frameRate}`)
  }
  const stepsPerFrame = STEP_RATE / frameRate
  const maxSteps = Math.floor((maxDurationMs / 1000) * STEP_RATE)
  const maxFrames = Math.floor(maxSteps / stepsPerFrame) + 1

  const tray = createTray()
  const random = new XorShift32(seed)
  const dice = Array.from({ length: diceCount }, (_, index) => {
    const body = createUncarvedDie(tray.materials.die)
    throwDie(body, initialPosition(diceCount, index), random)
    tray.world.addBody(body)

    return body
  })

  let step = 0
  const collisions = recordCollisions(dice, tray, () => step)
  const positions = new Float32Array(maxFrames * diceCount * 3)
  const rotations = new Float32Array(maxFrames * diceCount * 4)
  let frameCount = 0
  const recordFrame = () => {
    dice.forEach((body, index) => {
      const sample = frameCount * diceCount + index
      positions.set([body.position.x, body.position.y, body.position.z], sample * 3)
      rotations.set(
        [body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w],
        sample * 4,
      )
    })
    frameCount++
  }

  recordFrame()
  for (;;) {
    if (step >= maxSteps) {
      return { kind: 'rejected', reason: 'timeout', steps: step }
    }
    step++
    tray.world.step(1 / STEP_RATE)

    if (dice.some((body) => !isInsideTray(body.position.x, body.position.y, body.position.z))) {
      return { kind: 'rejected', reason: 'outOfTray', steps: step }
    }
    if (step % stepsPerFrame !== 0) {
      continue
    }
    recordFrame()
    // 最後のフレームで全ダイスが静止しているように、記録したフレームで判定する
    if (dice.every((body) => body.sleepState === Body.SLEEPING)) {
      break
    }
  }

  const durationMs = ((frameCount - 1) * 1000) / frameRate
  if (durationMs < minDurationMs) {
    return { kind: 'rejected', reason: 'tooShort', steps: step }
  }

  const topFaces = dice.map(({ quaternion: { x, y, z, w } }) => topFaceOf(x, y, z, w))
  const minAlignment = Math.cos((maxTiltDegrees * Math.PI) / 180)
  if (topFaces.some(({ alignment }) => alignment < minAlignment)) {
    return { kind: 'rejected', reason: 'tilted', steps: step }
  }

  return {
    kind: 'accepted',
    steps: step,
    recording: {
      diceCount,
      frameRate,
      seed,
      naturalFaces: topFaces.map(({ face }) => face),
      // 長さを合わせた複製にする（Worker から Transferable で渡すときに、余りを送らないように）
      positions: positions.slice(0, frameCount * diceCount * 3),
      rotations: rotations.slice(0, frameCount * diceCount * 4),
      collisions,
    },
  }
}

type Tray = {
  readonly world: World
  readonly floor: Body
  readonly materials: { readonly die: Material }
}

/** 床・天井・壁のあるトレイ。天井は見えない板で、ダイスが外に飛び出さないようにする。 */
function createTray(): Tray {
  const world = new World({ allowSleep: true, gravity: new Vec3(0, GRAVITY, 0) })
  const floorMaterial = new Material('floor')
  const wallMaterial = new Material('wall')
  const dieMaterial = new Material('die')
  world.addContactMaterial(
    new ContactMaterial(floorMaterial, dieMaterial, { restitution: 0.6, friction: 0.0005 }),
  )
  world.addContactMaterial(
    new ContactMaterial(wallMaterial, dieMaterial, { restitution: 0.9, friction: 0.0001 }),
  )
  world.addContactMaterial(
    new ContactMaterial(dieMaterial, dieMaterial, { restitution: 0.1, friction: 0 }),
  )

  const floor = new Body({ type: Body.STATIC, material: floorMaterial, shape: new Plane() })
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0)
  world.addBody(floor)

  const ceiling = new Body({ type: Body.STATIC, material: floorMaterial, shape: new Plane() })
  ceiling.position.set(0, TRAY.height, 0)
  ceiling.quaternion.setFromEuler(Math.PI / 2, 0, 0)
  world.addBody(ceiling)

  // 壁は、厚さ2の板を円周に並べて作る（板の内側の面が、半径 TRAY.radius の多角形になる）
  const wall = new Body({ type: Body.STATIC, material: wallMaterial })
  wall.position.set(0, TRAY.height / 2, 0)
  const centerRadius = TRAY.radius + 1
  const halfExtents = new Vec3(1, TRAY.height / 2, (Math.PI * centerRadius) / TRAY.wallSegments)
  for (let segment = 0; segment < TRAY.wallSegments; segment++) {
    const angle = (2 * Math.PI * segment) / TRAY.wallSegments
    const orientation = new Quaternion()
    orientation.setFromEuler(0, Math.PI - angle, 0, 'YZX')
    wall.addShape(
      new Box(halfExtents),
      new Vec3(Math.cos(angle) * centerRadius, 0, Math.sin(angle) * centerRadius),
      orientation,
    )
  }
  world.addBody(wall)

  return { world, floor, materials: { die: dieMaterial } }
}

/**
 * 物理のダイス。目を彫っていない、一様な立方体にする（09 の I-6）。
 *
 * - 形は箱1つだけ。目のくぼみや角の丸めなど、面ごとに違う形を足さない
 * - 密度は一様で、重心は中心（形をずらしたり回したりして置かない）
 *
 * こうしておけば、転がり方は面の番号と無関係になり、止まった後に面の回転を足して
 * どの出目にでも差し替えられる（P-1）。面の番号は、止まった姿勢から `FACE_AXES` で読み取るだけ。
 * 目の見た目は、描画のメッシュだけで作る。
 */
export function createUncarvedDie(material: Material): Body {
  const half = DIE_SIZE / 2

  return new Body({
    mass: 1,
    material,
    shape: new Box(new Vec3(half, half, half)),
    sleepTimeLimit: 0.1,
    angularDamping: 0.1,
  })
}

function initialPosition(diceCount: number, index: number): Vec3 {
  const [x, y, z] = INITIAL_LAYOUTS[diceCount]![index]!
  const position = new Vec3(x, y, z).scale(LAYOUT_SPACING)

  return position.vadd(LAYOUT_ORIGIN)
}

/** 初期姿勢をでたらめにし、中心から外れた点に力積を加えて投げる（回転がかかる）。 */
function throwDie(body: Body, position: Vec3, random: XorShift32): void {
  const impulse = new Vec3(random.between(-10, 10), random.between(-15, -5), random.between(20, 40))
  const offset = new Vec3(random.between(-1, 1), random.between(-1, 1), random.between(-1, 1))
  offset.normalize()
  offset.scale(random.between(1, 3), offset)
  const orientation = new Quaternion(
    random.between(-1, 1),
    random.between(-1, 1),
    random.between(-1, 1),
    random.between(-1, 1),
  )
  orientation.normalize()

  body.position.copy(position)
  body.quaternion.copy(orientation)
  body.applyImpulse(impulse, offset)
}

/** ダイスの衝突を記録する。同じダイスは `COLLISION_INTERVAL_MS` より詰めて記録しない。 */
function recordCollisions(
  dice: readonly Body[],
  tray: Tray,
  currentStep: () => number,
): TrajectoryCollision[] {
  const collisions: TrajectoryCollision[] = []
  const lastTimes = dice.map(() => Number.NEGATIVE_INFINITY)
  const targetOf = (other: Body): CollisionTarget =>
    dice.includes(other) ? 'die' : other === tray.floor ? 'floor' : 'wall'

  dice.forEach((body, dieIndex) => {
    body.addEventListener('collide', (event: { body: Body; contact: ContactEquation }) => {
      // イベントは world.step() の中で起きるので、進めている途中の刻みの終わりの時刻にする
      const timeMs = (currentStep() * 1000) / STEP_RATE
      if (timeMs - lastTimes[dieIndex]! < COLLISION_INTERVAL_MS) {
        return
      }
      lastTimes[dieIndex] = timeMs
      collisions.push({
        timeMs,
        dieIndex,
        target: targetOf(event.body),
        impactVelocity: Math.abs(event.contact.getImpactVelocityAlongNormal()),
        angularVelocity: body.angularVelocity.length(),
      })
    })
  })

  return collisions
}
