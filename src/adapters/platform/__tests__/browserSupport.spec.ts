import { describe, expect, it } from 'vitest'
import { detectSupport } from '../browserSupport'

describe('detectSupport', () => {
  it('RTCPeerConnection と IndexedDB があれば、どちらも使える', () => {
    expect(detectSupport({ RTCPeerConnection: class {}, indexedDB: {} })).toEqual({
      peerConnection: true,
      indexedDB: true,
    })
  })

  it('なければ、使えない', () => {
    expect(detectSupport({})).toEqual({ peerConnection: false, indexedDB: false })
    expect(detectSupport({ RTCPeerConnection: {}, indexedDB: null })).toEqual({
      peerConnection: false,
      indexedDB: false,
    })
  })

  it('調べるだけで例外を投げたら（保存を禁じた設定など）、使えないとする', () => {
    const scope = {
      RTCPeerConnection: class {},
      get indexedDB(): unknown {
        throw new DOMException('denied', 'SecurityError')
      },
    }

    expect(detectSupport(scope)).toEqual({ peerConnection: true, indexedDB: false })
  })
})
