import type { TrajectoryCache } from '../../application/ports/Trajectory'
import type { HostSessionId } from '../../domain/shared/HostSessionId'
import type { TrajectoryId } from '../../domain/shared/TrajectoryId'
import type { TrajectoryRef } from '../../domain/shared/TrajectoryRef'

/**
 * メモリ上の軌跡キャッシュ（07 の `InMemoryTrajectoryCache`）。
 * 消した軌跡への参照は持ち続けない（09 の A-1）。中身を Vue のリアクティブな状態に入れないこと（A-3）。
 */
export class InMemoryTrajectoryCache implements TrajectoryCache {
  private readonly sessions = new Map<HostSessionId, Map<TrajectoryId, ArrayBuffer>>()

  put(ref: TrajectoryRef, payload: ArrayBuffer): void {
    let session = this.sessions.get(ref.hostSessionId)
    if (session === undefined) {
      session = new Map()
      this.sessions.set(ref.hostSessionId, session)
    }
    session.set(ref.trajectoryId, payload)
  }

  get(ref: TrajectoryRef): ArrayBuffer | null {
    return this.sessions.get(ref.hostSessionId)?.get(ref.trajectoryId) ?? null
  }

  delete(ref: TrajectoryRef): void {
    const session = this.sessions.get(ref.hostSessionId)
    session?.delete(ref.trajectoryId)
    if (session?.size === 0) {
      this.sessions.delete(ref.hostSessionId)
    }
  }

  idsOf(hostSessionId: HostSessionId): TrajectoryId[] {
    return [...(this.sessions.get(hostSessionId)?.keys() ?? [])]
  }

  retainOnly(hostSessionId: HostSessionId): void {
    for (const session of this.sessions.keys()) {
      if (session !== hostSessionId) {
        this.sessions.delete(session)
      }
    }
  }
}
