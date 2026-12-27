import { Group, Mesh, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { DieFace } from '../../../../domain/shared/DieFace'
import { topFaceOf } from '../../../trajectory/geometry'
import { StageScene } from '../StageScene'

function diceOf(stage: StageScene): Group[] {
  return stage.scene.children.filter((child): child is Group => child instanceof Group)
}

describe('StageScene', () => {
  it('ダイスの数を合わせ、変わったら床に並べ直す', () => {
    const stage = new StageScene('low')

    stage.setDiceCount(3)
    expect(diceOf(stage)).toHaveLength(3)
    expect(diceOf(stage).map((die) => die.position.y)).toEqual([0.5, 0.5, 0.5])

    stage.setDiceCount(8)
    expect(diceOf(stage)).toHaveLength(8)
    stage.setDiceCount(1)
    expect(diceOf(stage)).toHaveLength(1)
    expect(diceOf(stage)[0]!.position.toArray()).toEqual([0, 0.5, 0])
  })

  it('止まっているダイスの出目を合わせる。すでにその出目なら動かさない', () => {
    const stage = new StageScene('low')
    const faces = [1, 2, 3, 4, 5, 6].map((face) => DieFace.of(face))
    const shown = () => diceOf(stage).map(({ quaternion: { x, y, z, w } }) => topFaceOf(x, y, z, w))
    stage.setDiceCount(6)

    stage.restWith(faces)
    expect(shown().map(({ face }) => face)).toEqual(faces)
    for (const { alignment } of shown()) {
      expect(alignment).toBeCloseTo(1, 9)
    }

    // 結果の表示と同じ順に、画面の左から並べる
    const [first, second] = diceOf(stage).map(({ position: { x, y, z } }) =>
      stage.screenXOf(x, y, z),
    )
    expect(first).toBeLessThan(second!)

    // 演出が終わった位置は、出目が同じなら保つ
    diceOf(stage)[0]!.position.set(2, 0.5, 1)
    stage.restWith(faces)
    expect(diceOf(stage)[0]!.position.toArray()).toEqual([2, 0.5, 1])

    // 違えば並べ直す
    stage.restWith([...faces].reverse())
    expect(shown().map(({ face }) => face)).toEqual([...faces].reverse())
    expect(diceOf(stage)[0]!.position.toArray()).not.toEqual([2, 0.5, 1])
  })

  it('位置と姿勢を当てはめる', () => {
    const stage = new StageScene('low')
    stage.setDiceCount(2)

    stage.setPoses(
      Float32Array.from([1, 2, 3, -1, 0.5, 0]),
      Float32Array.from([0, 0, 0, 1, 0, 1, 0, 0]),
    )

    const [first, second] = diceOf(stage)
    expect(first!.position.toArray()).toEqual([1, 2, 3])
    expect(second!.position.toArray()).toEqual([-1, 0.5, 0])
    expect(second!.quaternion.toArray()).toEqual([0, 1, 0, 0])
  })

  it('品質が「低」なら影を描かず丸い影の絵を置き、それ以外は影を描く', () => {
    const blobShadows = (stage: StageScene) =>
      stage.scene.children.filter(
        (child) =>
          child instanceof Mesh && child.geometry.type === 'CircleGeometry' && child.visible,
      ).length - 1 // 床の円を除く

    const low = new StageScene('low')
    low.setDiceCount(2)
    expect(low.light.castShadow).toBe(false)
    expect(blobShadows(low)).toBe(2)
    const vertices = () => (diceOf(low)[0]!.children[1] as Mesh).geometry.attributes.position!.count
    const lowVertices = vertices()

    low.setQuality('standard')
    expect(low.light.castShadow).toBe(true)
    expect(blobShadows(low)).toBe(0)
    // ダイスのメッシュも、品質の細かさで作り直す
    expect(vertices()).toBeGreaterThan(lowVertices)
  })

  it('点が画面の左右のどこに見えるかを求める（カメラを回すと変わる）', () => {
    const stage = new StageScene('low')
    stage.setAspect(1)

    // 初めのカメラは、z の負の側から +z の向きを見下ろしているので、x が負の側が画面の右になる
    expect(stage.screenXOf(0, 0.5, 0)).toBeCloseTo(0, 9)
    expect(stage.screenXOf(-3, 0.5, 0)).toBeGreaterThan(0.3)
    expect(stage.screenXOf(3, 0.5, 0)).toBeLessThan(-0.3)
    // トレイの中は画面に収まる
    expect(Math.abs(stage.screenXOf(4, 0.5, 0))).toBeLessThan(1)

    // 半周回す（1ピクセルで 0.01 ラジアン）と、左右が入れ替わる
    stage.orbit(Math.PI / 0.01, 0)
    expect(stage.screenXOf(-3, 0.5, 0)).toBeLessThan(-0.3)
  })

  it('カメラは注視点からの距離を変えずに回り、真上や真横を越えない', () => {
    const stage = new StageScene('low')
    const lookAt = new Vector3(0, 2.5, 0)
    const distance = stage.camera.position.distanceTo(lookAt)

    stage.orbit(120, 0)
    expect(stage.camera.position.distanceTo(lookAt)).toBeCloseTo(distance, 9)

    stage.orbit(0, 10_000)
    expect(stage.camera.position.y).toBeLessThan(lookAt.y + distance)
    stage.orbit(0, -10_000)
    expect(stage.camera.position.y).toBeGreaterThan(lookAt.y)
  })

  it('縦長の領域では縦の画角を広げ、横に見える範囲を正方形のときと同じにする', () => {
    const stage = new StageScene('low')
    const halfWidth = () => Math.tan((stage.camera.fov * Math.PI) / 360) * stage.camera.aspect

    stage.setAspect(1)
    const square = halfWidth()
    stage.setAspect(0.5)
    expect(halfWidth()).toBeCloseTo(square, 9)
    stage.setAspect(2)
    expect(stage.camera.fov).toBeCloseTo(20, 9)
  })
})
