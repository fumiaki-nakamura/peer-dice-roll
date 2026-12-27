import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { toggleSamplePacking } from '../src/adapters/sound/packedSample.ts'

/*
 * 効果音の素材（WAV など、ブラウザが読める音声）を詰めて、アプリが読むファイルにする（docs/domain/08 の Q-56）。
 * 元の音声ファイルは、リポジトリに入れない。
 *
 * 差し替えるとき: `node scripts/packSound.ts <音声ファイル>`（Node.js 24）
 */

const source = process.argv[2]
if (source === undefined) {
  throw new Error('音声ファイルを指定する: node scripts/packSound.ts <音声ファイル>')
}
const output = fileURLToPath(new URL('../src/adapters/sound/impact.bin', import.meta.url))
writeFileSync(
  output,
  new Uint8Array(toggleSamplePacking(new Uint8Array(readFileSync(source)).buffer)),
)
console.log(output)
