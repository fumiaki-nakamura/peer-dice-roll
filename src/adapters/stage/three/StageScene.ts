import {
  AmbientLight,
  type BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector3,
} from 'three'
import { DieFace } from '../../../domain/shared/DieFace'
import { TRAY, topFaceOf } from '../../trajectory/geometry'
import { faceRotationOf } from '../faceRotation'
import { QUALITY_PRESETS, type RenderQuality } from '../renderQuality'
import { createDieGeometry, createPipPlatesGeometry } from './diceGeometry'

/*
 * 3D の場面（旧実装の `ThreeDiceWorld` から、物理演算を除いて移植）。トレイ・光・カメラ・ダイス。
 * 描画（WebGL）は持たないので、テストでも作れる。
 */

/** カメラの位置と注視点（旧実装と同じ）。 */
const CAMERA_POSITION = new Vector3(0, 30, -1.65)
const LOOK_AT = new Vector3(0, 2.5, 0)
/** カメラを回すときの、仰角の範囲。 */
const MIN_PHI = 0.1
const MAX_PHI = Math.PI / 2 - 0.01
/** ドラッグの量（ピクセル）から角度への係数。 */
const THETA_PER_PIXEL = -0.01
const PHI_PER_PIXEL = 0.007
/** 正方形の領域に描くときの画角（度）。 */
const FIELD_OF_VIEW = 20

/** 演出していないときに、ダイスを床に並べて置く間隔。 */
const RESTING_SPACING = 1.4
const ONE = DieFace.of(1)

export class StageScene {
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 300)
  readonly light: PointLight
  private readonly dice: Group[] = []
  private readonly blobShadows: Mesh[] = []
  private quality: RenderQuality
  private dieGeometry: BufferGeometry
  private readonly pipGeometry = createPipPlatesGeometry()
  private readonly materials = {
    floor: new MeshStandardMaterial({
      color: 0x6d2b03,
      roughness: 0.6,
      metalness: 0.4,
      side: DoubleSide,
    }),
    wall: new MeshStandardMaterial({
      color: 0xc75108,
      opacity: 0.1,
      transparent: true,
      roughness: 0.1,
      metalness: 0.6,
      side: DoubleSide,
    }),
    die: new MeshStandardMaterial({ color: 0xeeeeee }),
    redPip: new MeshStandardMaterial({ color: 0xff0000, side: DoubleSide }),
    blackPip: new MeshStandardMaterial({ color: 0x000000, side: DoubleSide }),
    blobShadow: new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3 }),
  }
  private readonly blobShadowGeometry = new CircleGeometry(0.6, 24)
  private readonly lookAtDistance: number
  /** `screenXOf` の計算に使い回す。 */
  private readonly projected = new Vector3()
  private theta: number
  private phi: number

  constructor(quality: RenderQuality) {
    this.quality = quality
    this.dieGeometry = createDieGeometry(QUALITY_PRESETS[quality].segments)

    const offset = new Vector3().subVectors(CAMERA_POSITION, LOOK_AT)
    this.lookAtDistance = offset.length()
    this.theta = Math.atan2(offset.x, offset.z)
    this.phi = Math.asin(offset.y / this.lookAtDistance)
    this.placeCamera()

    this.light = new PointLight(0xffffff, 3, TRAY.height + 60, 0.1)
    this.light.position.set(CAMERA_POSITION.x, CAMERA_POSITION.y + 20, CAMERA_POSITION.z)
    this.light.shadow.camera.near = 5
    this.light.shadow.camera.far = 400
    this.scene.add(this.light, new AmbientLight(0xffffff, 0.5))
    this.addTray()
    this.applyShadows()
  }

  /** いま並んでいるダイスの数。 */
  get diceCount(): number {
    return this.dice.length
  }

  /** ダイスの数を合わせる。変わったら、床に1列（6個目からは2列）に並べ直す。 */
  setDiceCount(diceCount: number): void {
    if (diceCount === this.dice.length) {
      return
    }
    while (this.dice.length > diceCount) {
      this.scene.remove(this.dice.pop()!, this.blobShadows.pop()!)
    }
    while (this.dice.length < diceCount) {
      const die = this.createDie()
      const shadow = new Mesh(this.blobShadowGeometry, this.materials.blobShadow)
      shadow.rotation.x = -Math.PI / 2
      this.dice.push(die)
      this.blobShadows.push(shadow)
      this.scene.add(die, shadow)
    }
    this.applyShadows()
    this.layOutResting()
  }

  /** 止まっているダイスの上面を `faces` にする。すでにそうなら（演出が終わった位置のまま）動かさず、違えば並べ直す。 */
  restWith(faces: readonly DieFace[]): void {
    const shown = this.dice.every(({ quaternion: { x, y, z, w } }, index) => {
      return topFaceOf(x, y, z, w).face === faces[index]
    })
    if (!shown) {
      this.layOutResting(faces)
    }
  }

  /** 各ダイスの位置 (x, y, z) と姿勢 (x, y, z, w) を当てはめる。 */
  setPoses(positions: Float32Array, rotations: Float32Array): void {
    this.dice.forEach((die, index) => {
      die.position.fromArray(positions, index * 3)
      die.quaternion.fromArray(rotations, index * 4)
      this.placeBlobShadow(index)
    })
  }

  /** 描画の品質を変える（ダイスのメッシュの細かさと影）。 */
  setQuality(quality: RenderQuality): void {
    if (quality === this.quality) {
      return
    }
    this.quality = quality
    const previous = this.dieGeometry
    this.dieGeometry = createDieGeometry(QUALITY_PRESETS[quality].segments)
    for (const die of this.dice) {
      ;(die.children[1] as Mesh).geometry = this.dieGeometry
    }
    previous.dispose()
    this.applyShadows()
    // 影の有無はシェーダーに組み込まれるので、材質を作り直させる
    for (const material of Object.values(this.materials)) {
      material.needsUpdate = true
    }
  }

  /** ドラッグの量（ピクセル）だけ、注視点のまわりにカメラを回す。距離は変えない。 */
  orbit(deltaX: number, deltaY: number): void {
    this.theta += deltaX * THETA_PER_PIXEL
    this.phi = Math.max(MIN_PHI, Math.min(MAX_PHI, this.phi + deltaY * PHI_PER_PIXEL))
    this.placeCamera()
  }

  /** 描く領域の縦横比。縦長なら縦の画角を広げ、横幅に入る範囲を正方形のときと同じにする。 */
  setAspect(aspect: number): void {
    const halfAngle = ((FIELD_OF_VIEW / 2) * Math.PI) / 180
    this.camera.aspect = aspect
    this.camera.fov = (2 * Math.atan(Math.tan(halfAngle) / Math.min(1, aspect)) * 180) / Math.PI
    this.camera.updateProjectionMatrix()
  }

  /** 点 (x, y, z) が、今のカメラで画面のどこに見えるか（左右。−1: 左端〜1: 右端）。衝突音の左右の定位に使う。 */
  screenXOf(x: number, y: number, z: number): number {
    this.camera.updateMatrixWorld()

    return this.projected.set(x, y, z).project(this.camera).x
  }

  /** 作ったメッシュの形と材質を手放す。 */
  dispose(): void {
    this.dieGeometry.dispose()
    this.pipGeometry.dispose()
    this.blobShadowGeometry.dispose()
    for (const material of Object.values(this.materials)) {
      material.dispose()
    }
    this.scene.traverse((object) => {
      if (object instanceof Mesh && object.geometry !== this.dieGeometry) {
        ;(object.geometry as BufferGeometry).dispose()
      }
    })
  }

  private createDie(): Group {
    const pips = new Mesh(this.pipGeometry, [this.materials.redPip, this.materials.blackPip])
    const body = new Mesh(this.dieGeometry, this.materials.die)

    return new Group().add(pips, body)
  }

  private addTray(): void {
    const floor = new Mesh(new CircleGeometry(TRAY.radius, TRAY.wallSegments), this.materials.floor)
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    const wall = new Mesh(
      new CylinderGeometry(TRAY.radius, TRAY.radius, TRAY.height, TRAY.wallSegments, 1, true),
      this.materials.wall,
    )
    wall.position.y = TRAY.height / 2
    wall.receiveShadow = true
    this.scene.add(floor, wall)
  }

  /** 品質に合わせて、影を描くか、丸い影の絵を置くかを切り替える。 */
  private applyShadows(): void {
    const { shadowMapSize } = QUALITY_PRESETS[this.quality]
    const realShadows = shadowMapSize > 0
    this.light.castShadow = realShadows
    this.light.shadow.mapSize.set(shadowMapSize || 1, shadowMapSize || 1)
    this.light.shadow.map?.dispose()
    this.light.shadow.map = null
    for (const die of this.dice) {
      ;(die.children[1] as Mesh).castShadow = realShadows
    }
    for (const shadow of this.blobShadows) {
      shadow.visible = !realShadows
    }
  }

  private layOutResting(faces: readonly DieFace[] = []): void {
    const count = this.dice.length
    const firstRow = Math.min(count, 5)
    this.dice.forEach((die, index) => {
      const row = index < 5 ? 0 : 1
      const inRow = row === 0 ? firstRow : count - 5
      const column = row === 0 ? index : index - 5
      // 初めのカメラでは x の負の側が画面の右になる。結果の表示と同じく、左から順に並べる
      die.position.set(
        ((inRow - 1) / 2 - column) * RESTING_SPACING,
        0.5,
        count > 5 ? (row === 0 ? 0.7 : -0.7) : 0,
      )
      // 回していない姿勢では1の面が上なので、そこから見せる面を上に向ける
      die.quaternion.fromArray(faceRotationOf(ONE, faces[index] ?? ONE))
      this.placeBlobShadow(index)
    })
  }

  private placeBlobShadow(index: number): void {
    const { position } = this.dice[index]!
    this.blobShadows[index]!.position.set(position.x, 0.01, position.z)
  }

  private placeCamera(): void {
    this.camera.position.set(
      LOOK_AT.x + this.lookAtDistance * Math.cos(this.phi) * Math.sin(this.theta),
      LOOK_AT.y + this.lookAtDistance * Math.sin(this.phi),
      LOOK_AT.z + this.lookAtDistance * Math.cos(this.phi) * Math.cos(this.theta),
    )
    this.camera.lookAt(LOOK_AT)
  }
}
