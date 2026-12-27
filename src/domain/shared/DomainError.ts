/**
 * ドメインの例外の種類。
 *
 * 値と出目・軌跡に関するもの:
 * - `INVALID_VALUE`: 値オブジェクトなどに範囲外の値が渡された
 * - `BAG_DICE_LIMIT`: バッグ方式で5個以上のダイスを振ろうとした（O-1）
 * - `FORMAT_MISMATCH`: 軌跡プールと違うデータ形式の版の軌跡を入れようとした（T-8）
 *
 * ルームに関するもの（07 の拒否理由コードと同じ名前。ホストはこのコードのまま拒否を返す）:
 * - `ROOM_FULL`: 端末かプレイヤーが上限に達している（R-1）
 * - `GAME_IN_PROGRESS`: ゲーム中にはできない操作（R-20, R-21, R-25）
 * - `GAME_NOT_STARTED`: ゲーム開始前にはできない操作（R-24 など）
 * - `INVALID_NAME`: プレイヤー名が空・長すぎる・制御文字を含む（R-3）
 * - `NOT_YOUR_PLAYER`: 自分の端末のプレイヤーではない（R-13）
 * - `NOT_YOUR_TURN`: 順番制で、手番プレイヤーではない（R-7, R-9）
 * - `ALREADY_ROLLED`: 順番制で、この手番にもう振った（R-8）
 * - `REROLL_REQUIRED`: 振り直しを指示されているので、振り直すまで手番を終えられない（R-17）
 * - `ROLL_IN_PROGRESS`: ほかのロールの演出が終わっていない（R-26）
 * - `NOT_READY`: オンラインの全端末が受け取り済みの軌跡がない（準備中。T-9）
 * - `FORBIDDEN`: ホストだけの操作、またはしてはいけない操作（R-4, R-10, R-12 など）
 * - `NOT_JOINED`: ルームにいない端末
 */
export type DomainErrorCode =
  | 'INVALID_VALUE'
  | 'BAG_DICE_LIMIT'
  | 'FORMAT_MISMATCH'
  | 'ROOM_FULL'
  | 'GAME_IN_PROGRESS'
  | 'GAME_NOT_STARTED'
  | 'INVALID_NAME'
  | 'NOT_YOUR_PLAYER'
  | 'NOT_YOUR_TURN'
  | 'ALREADY_ROLLED'
  | 'REROLL_REQUIRED'
  | 'ROLL_IN_PROGRESS'
  | 'NOT_READY'
  | 'FORBIDDEN'
  | 'NOT_JOINED'

/** ドメインの規則に反する操作や値を拒否するときの例外。 */
export class DomainError extends Error {
  override readonly name = 'DomainError'
  readonly code: DomainErrorCode

  constructor(code: DomainErrorCode, message: string) {
    super(message)
    this.code = code
  }
}
