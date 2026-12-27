import type { HostSessionId } from './HostSessionId'
import type { TrajectoryId } from './TrajectoryId'

/**
 * ロールに使った軌跡の参照。軌跡 ID はホストのセッションごとの番号なので、セッション ID と組にする。
 * ロール記録が持ち、各端末は軌跡キャッシュからこの参照で軌跡を探す。
 */
export type TrajectoryRef = {
  readonly hostSessionId: HostSessionId
  readonly trajectoryId: TrajectoryId
}
