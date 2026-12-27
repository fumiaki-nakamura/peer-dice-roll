/**
 * xxHash64（シード0）。非暗号学的な 64bit ハッシュで、状態の食い違いの検出に使う（07 の 1.1）。
 *
 * 目的は不具合による食い違いの検出で、改ざん対策ではない。Web Crypto の SHA-256 は非同期なので、
 * イベントの当てはめと順序を合わせやすい同期の実装にした。扱うのは記録1件分などの小さな入力なので、
 * BigInt で書いた素直な実装で足りる。
 *
 * 仕様: https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md
 */

const MASK = 0xffffffffffffffffn
const PRIME1 = 0x9e3779b185ebca87n
const PRIME2 = 0xc2b2ae3d27d4eb4fn
const PRIME3 = 0x165667b19e3779f9n
const PRIME4 = 0x85ebca77c2b2ae63n
const PRIME5 = 0x27d4eb2f165667c5n

function rotateLeft(value: bigint, bits: bigint): bigint {
  return ((value << bits) | (value >> (64n - bits))) & MASK
}

function round(accumulator: bigint, lane: bigint): bigint {
  const added = (accumulator + lane * PRIME2) & MASK

  return (rotateLeft(added, 31n) * PRIME1) & MASK
}

function mergeRound(accumulator: bigint, lane: bigint): bigint {
  return ((accumulator ^ round(0n, lane)) * PRIME1 + PRIME4) & MASK
}

/** バイト列の xxHash64（シード0）を返す。 */
export function xxhash64(bytes: Uint8Array): bigint {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const length = bytes.byteLength
  let offset = 0
  let hash: bigint

  if (length >= 32) {
    let v1 = (PRIME1 + PRIME2) & MASK
    let v2 = PRIME2
    let v3 = 0n
    let v4 = -PRIME1 & MASK
    while (offset + 32 <= length) {
      v1 = round(v1, view.getBigUint64(offset, true))
      v2 = round(v2, view.getBigUint64(offset + 8, true))
      v3 = round(v3, view.getBigUint64(offset + 16, true))
      v4 = round(v4, view.getBigUint64(offset + 24, true))
      offset += 32
    }
    hash =
      (rotateLeft(v1, 1n) + rotateLeft(v2, 7n) + rotateLeft(v3, 12n) + rotateLeft(v4, 18n)) & MASK
    hash = mergeRound(hash, v1)
    hash = mergeRound(hash, v2)
    hash = mergeRound(hash, v3)
    hash = mergeRound(hash, v4)
  } else {
    hash = PRIME5
  }

  hash = (hash + BigInt(length)) & MASK

  while (offset + 8 <= length) {
    hash ^= round(0n, view.getBigUint64(offset, true))
    hash = (rotateLeft(hash, 27n) * PRIME1 + PRIME4) & MASK
    offset += 8
  }
  if (offset + 4 <= length) {
    hash ^= (BigInt(view.getUint32(offset, true)) * PRIME1) & MASK
    hash = (rotateLeft(hash, 23n) * PRIME2 + PRIME3) & MASK
    offset += 4
  }
  while (offset < length) {
    hash ^= (BigInt(view.getUint8(offset)) * PRIME5) & MASK
    hash = (rotateLeft(hash, 11n) * PRIME1) & MASK
    offset += 1
  }

  hash ^= hash >> 33n
  hash = (hash * PRIME2) & MASK
  hash ^= hash >> 29n
  hash = (hash * PRIME3) & MASK
  hash ^= hash >> 32n

  return hash
}
