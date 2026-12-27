# vendor/peer-ts-promise

通信ライブラリ peer-ts-promise のビルド成果物。アプリはここを `file:./vendor/peer-ts-promise` で読み込む。
ライブラリそのものは別のリポジトリで作る（docs/domain/07 の「通信ライブラリ」）。ここは手で直さない。

| 項目 | 値 |
|---|---|
| 元のリポジトリ | `fumiaki-nakamura/peer-ts-promise`（手元では `../peer-ts-promise`） |
| 元のコミット | `975402b78b63267af48edf99e1555e84460add9b`（2026-11-02 16:58 +0900「peer-ts-promise の初回実装」） |
| 取り込んだ日 | 2026-11-08 |
| 中身 | `dist/`（ビルド成果物と型定義、ソースマップ。ソースマップには元のソースを含む）、`LICENSE`、`README.md`、`package.json` |

`package.json` は、使うのに要る項目だけを残している（`scripts` と `devDependencies` は除いた。取り込んだ先で何も動かさないため）。

## 更新のしかた

1. ライブラリのリポジトリで、変更をコミットしてから `npm run check`（型検査・テスト・ビルド）を通す
2. `dist/` の3つのファイル、`LICENSE`、`README.md` をここにコピーする。`package.json` は、上の項目だけを残して写す
3. この表の「元のコミット」と「取り込んだ日」を書き換える
4. アプリで `npm install` してから、テストとビルドを通す
