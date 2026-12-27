/** 招待（01 の `Invitation`）。ホストの宛先（PeerJS の ID）と、参加に必要な秘密の文字列。 */
export type Invitation = {
  readonly hostPeerId: string
  readonly inviteToken: string
}

/** 招待リンクのクエリパラメータの名前（07 の 4.1: `?h=<ホストの Peer ID>&t=<招待トークン>`）。 */
const HOST_PARAM = 'h'
const TOKEN_PARAM = 't'

/** PeerJS の ID と招待トークンに使える文字（英数字・ハイフン・下線）。長さにも上限を設ける。 */
const SAFE_VALUE = /^[A-Za-z0-9_-]{1,128}$/

export const Invitation = {
  /**
   * 招待リンク（01 の `InviteUrl`）。公開 URL（`VITE_PUBLIC_URL`）に招待のパラメータを付ける。
   * `location` からは組み立てない（アプリ化したときの URL は外から開けないため。07 の 4.3, M-2）。
   */
  toUrl(publicUrl: string, invitation: Invitation): string {
    const url = new URL(publicUrl)
    url.searchParams.set(HOST_PARAM, invitation.hostPeerId)
    url.searchParams.set(TOKEN_PARAM, invitation.inviteToken)

    return url.toString()
  },

  /** URL から招待を読む。招待のパラメータがない・不正なら `null`。 */
  fromUrl(url: string): Invitation | null {
    let params: URLSearchParams
    try {
      params = new URL(url).searchParams
    } catch {
      return null
    }
    const hostPeerId = params.get(HOST_PARAM)
    const inviteToken = params.get(TOKEN_PARAM)
    if (
      hostPeerId === null ||
      inviteToken === null ||
      !SAFE_VALUE.test(hostPeerId) ||
      !SAFE_VALUE.test(inviteToken)
    ) {
      return null
    }

    return { hostPeerId, inviteToken }
  },

  /** 招待のパラメータを消した URL（読み込んだ後に、アドレスバーから消すのに使う。04 の 1.2）。 */
  withoutInvitation(url: string): string {
    const parsed = new URL(url)
    parsed.searchParams.delete(HOST_PARAM)
    parsed.searchParams.delete(TOKEN_PARAM)

    return parsed.toString()
  },
}
