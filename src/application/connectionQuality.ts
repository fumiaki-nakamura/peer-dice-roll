/**
 * 接続の品質（UC-22。07 の U-2 では電波の本数で示す）。3 がいちばん良く、0 は切れている。
 * 往復の時間（ping。10秒ごと）から決める。
 */
export type ConnectionQuality = 0 | 1 | 2 | 3

/** 往復の時間から品質を決める（旧実装と同じ: 300ms 未満で 3、1000ms 未満で 2、それ以上で 1）。 */
export function qualityOfRtt(rttMs: number): ConnectionQuality {
  if (rttMs < 300) {
    return 3
  }

  return rttMs < 1000 ? 2 : 1
}

/** いくつかの接続のうち、いちばん悪い品質（ホストが全体を見るとき）。接続がなければ `null`。 */
export function worstQuality(qualities: Iterable<ConnectionQuality>): ConnectionQuality | null {
  let worst: ConnectionQuality | null = null
  for (const quality of qualities) {
    if (worst === null || quality < worst) {
      worst = quality
    }
  }

  return worst
}
