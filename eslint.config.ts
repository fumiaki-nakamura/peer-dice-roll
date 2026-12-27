import { globalIgnores } from 'eslint/config'
import { defineConfigWithVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'
import pluginVue from 'eslint-plugin-vue'
import pluginOxlint from 'eslint-plugin-oxlint'
import skipFormatting from 'eslint-config-prettier/flat'

const CANNON_ES = {
  name: 'cannon-es',
  message:
    '物理エンジンは src/adapters/physics/worker/ の中でだけ読み込む（docs/domain/09 の I-1, I-4）',
}
const PEER_TS_PROMISE = {
  name: 'peer-ts-promise',
  message: '通信ライブラリは src/adapters/peerjs/ の中でだけ読み込む（docs/domain/07）',
}

// To allow more languages other than `ts` in `.vue` files, uncomment the following lines:
// import { configureVueProject } from '@vue/eslint-config-typescript'
// configureVueProject({ scriptLangs: ['ts', 'tsx'] })
// More info at https://github.com/vuejs/eslint-config-typescript/#advanced-setup

export default defineConfigWithVueTs(
  {
    name: 'app/files-to-lint',
    files: ['**/*.{vue,ts,mts,tsx}'],
  },

  globalIgnores(['**/dist/**', '**/dist-ssr/**', '**/coverage/**', 'vendor/**']),

  ...pluginVue.configs['flat/essential'],
  vueTsConfigs.recommended,

  ...pluginOxlint.buildFromOxlintConfigFile('.oxlintrc.json'),

  // 外部のライブラリを読み込んでよい場所を限る（docs/domain/07 の「依存の向き」、09 の「原則を守るための仕組み」）。
  // ファイルに合う設定のうち最後のものが使われるので、場所ごとに、読み込めないものだけを並べる。
  {
    name: 'app/restricted-imports',
    files: ['src/**/*.{ts,vue}'],
    rules: { 'no-restricted-imports': ['error', { paths: [CANNON_ES, PEER_TS_PROMISE] }] },
  },
  {
    name: 'app/restricted-imports/physics-worker',
    files: ['src/adapters/physics/worker/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { paths: [PEER_TS_PROMISE] }] },
  },
  {
    name: 'app/restricted-imports/peerjs',
    files: ['src/adapters/peerjs/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { paths: [CANNON_ES] }] },
  },

  skipFormatting,
)
