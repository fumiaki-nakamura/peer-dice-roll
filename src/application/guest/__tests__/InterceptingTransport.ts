import type { LocalGuestTransport } from '../../../adapters/local/LocalTransport'
import type { GuestTransport } from '../../ports/Transport'
import type {
  EventMessage,
  GuestMessageMap,
  GuestRequestMap,
  HeartbeatMessage,
} from '../../protocol/messages'

/** 届いたものを書き換える関数。`null` を返すと捨てる。 */
type Interceptor<T> = (message: T) => T | null

/**
 * 届いたイベントとハートビートを、捨てたり書き換えたりできる通信（テスト用）。
 * 取りこぼしや食い違いを起こすのに使う。それ以外は中の通信にそのまま任せる。
 */
export class InterceptingTransport implements GuestTransport {
  readonly inner: LocalGuestTransport
  interceptEvent: Interceptor<EventMessage> | null = null
  interceptHeartbeat: Interceptor<HeartbeatMessage> | null = null
  /** `hello` の応答を返す直前に呼ぶ（応答より先に別のメッセージが届いた状況を作る）。 */
  beforeHelloReply: (() => void) | null = null
  private handlers: Parameters<GuestTransport['listen']>[0] | null = null

  constructor(inner: LocalGuestTransport) {
    this.inner = inner
  }

  /** ホストから準備中かどうかが届いたことにする。 */
  injectReadiness(ready: boolean): void {
    this.handlers?.messages.readiness({ ready })
  }

  listen(handlers: Parameters<GuestTransport['listen']>[0]): void {
    this.handlers = handlers
    this.inner.listen({
      status: handlers.status,
      messages: {
        ...handlers.messages,
        event: (message) => {
          const passed = this.interceptEvent === null ? message : this.interceptEvent(message)
          if (passed !== null) {
            handlers.messages.event(passed)
          }
        },
        heartbeat: (message) => {
          const passed =
            this.interceptHeartbeat === null ? message : this.interceptHeartbeat(message)
          if (passed !== null) {
            handlers.messages.heartbeat(passed)
          }
        },
      },
    })
  }

  connect(): Promise<void> {
    return this.inner.connect()
  }

  async request<K extends keyof GuestRequestMap>(
    path: K,
    input: GuestRequestMap[K]['input'],
  ): Promise<GuestRequestMap[K]['output']> {
    const reply = await this.inner.request(path, input)
    if (path === 'hello') {
      this.beforeHelloReply?.()
    }

    return reply
  }

  send<K extends keyof GuestMessageMap>(path: K, message: GuestMessageMap[K]): void {
    this.inner.send(path, message)
  }

  close(): void {
    this.inner.close()
  }
}

/** 次の1件だけ、書き換えるか捨てる。 */
export function once<T>(interceptor: Interceptor<T>): Interceptor<T> {
  let used = false

  return (message) => {
    if (used) {
      return message
    }
    used = true

    return interceptor(message)
  }
}
