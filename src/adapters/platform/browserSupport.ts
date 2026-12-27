import type { PlatformSupport } from '../../application/ports/Platform'

/** 調べる場所（`window`）。テストでは素のオブジェクトを渡す。 */
export type SupportScope = {
  readonly RTCPeerConnection?: unknown
  readonly indexedDB?: unknown
}

/**
 * ブラウザで使える機能を確かめる（07 の 4.4）。通信に要る `RTCPeerConnection` と、IndexedDB。
 * 古いブラウザや一部のアプリ内ブラウザには、どちらかがないことがある。
 */
export function detectSupport(scope: SupportScope): PlatformSupport {
  return {
    peerConnection: has(() => typeof scope.RTCPeerConnection === 'function'),
    indexedDB: has(() => scope.indexedDB !== undefined && scope.indexedDB !== null),
  }
}

/** 調べるだけで例外を投げるブラウザがある（保存を禁じた設定の IndexedDB など）ので、そのときは「ない」とする。 */
function has(check: () => boolean): boolean {
  try {
    return check()
  } catch {
    return false
  }
}
