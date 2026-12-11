# コードの品質検査

どの道具がどの検査を受け持ち、なぜその規則を足したり外したりしたのかを書く。規則の中身と値は `vite.config.ts` が正で、ここには貼らない。

## 検査

| 検査       | 受け持つもの                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `vp check` | 整形 (Oxfmt)、lint (Oxlint)、型検査を 1 回で行う。`vp check --fix` は直せるものを直す。変更を出す前に必ず通す |
| `vp test`  | Vitest                                                                                                        |

lint は型情報を使う (`typeAware`) うえ、型検査もする (`typeCheck`)。型の誤りも lint の誤りと同じく検査で止まる。

## lint

基本は `@nkzw/oxlint-config` で、Oxlint の `typescript`、`import`、`jsx-a11y`、`oxc`、`promise`、`react`、`unicorn`、`vitest` に加えて、次の JS プラグインを持つ。

- `@nkzw/eslint-plugin`: `instanceof` の禁止、`useEffect` の依存配列の必須など。
- `quality/*` の 12 規則: 配列の `filter` → `map`、型を広げてからの断定、`unknown` を返す関数、`Reflect.get` などを禁じる。
- `eslint-plugin-no-only-tests`: `.only` を残したテストを止める。

### このリポジトリで足したもの

| 規則                         | 理由                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `oxc/no-accumulating-spread` | ループの中で spread して配列やオブジェクトを作り直すと、件数の 2 乗の時間がかかる              |
| `no-restricted-imports`      | デモ専用コード (`demo/`) の参照を許可した継ぎ目だけに閉じる ([demo/README.md](demo/README.md)) |

型の断定 (`as`) には直前に `// SAFETY:` で理由を書く (例: `src/ui/Senbazuru.tsx`)。lint は検査しないので、書き忘れは読む人が見つける。`void/db`・`void/env`・`void/auth` は差し替える口が無いので、テストはこれらと XRPL の送受信を `vi.mock` で差し替える。

### このリポジトリで変えたもの

| 規則                             | 設定                       | 理由                                                                                                                                                                            |
| -------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import/no-namespace`            | `valibot` だけ許す         | valibot は `import * as v` で書く前提のライブラリで、名前つきで読むと `string`、`object`、`parse` がローカルの名前を隠す                                                        |
| `unicorn/prefer-dom-node-append` | 切る                       | 自動修正が `const el = parent.appendChild(child)` を `parent.append(child)` に書き換え、戻り値が `undefined` になる。これで地図のポップアップが押すたびに例外を出す不具合が出た |
| `no-console`                     | `db/demo/seed.ts` だけ切る | シードの出力のため                                                                                                                                                              |

## 整形

Oxfmt (Vite+ の `fmt`) が整形する。シングルクォートに統一し、import、`package.json` の scripts、Tailwind のクラス (`src/App.css` を基準にする) を並べ替える。インデントなどの細かい値は設定ファイルが持つ。

## lint と整形の対象外

| 対象                                                                                                | 理由                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルドと生成物 (`dist`、`.cloudflare`、`.fate`、`.void`、`.void-wrangler.jsonc`)                    | 人が書くものではない                                                                                                                                              |
| ロックファイル (`void.lock.json`、`bun.lock`)、Drizzle メタ (`db/migrations/meta/**`)。整形だけ外す | 人が書くものではない。lint はもともと JS/TS しか読まないので、lint の対象外には書いていない (`vite.config.ts` に `vite.config.ts.timestamp-*` などの全一覧がある) |
| Slidev のスライド (`slides/*.md`)。整形だけ外す                                                     | 整形すると、スライドごとの frontmatter の `---` の後ろに空行が入り、frontmatter が別のスライドになる                                                              |
| エージェントの設定 (`.agents/`、`.claude/`、`.codex/`、`.cursor/` など)                             | アプリのコードではない。`.agents/skills/verify-eco/` の確認用スクリプトもここに入るので、lint されない                                                            |

## 画面の文言 (fbtee)

画面の文言は英語で書き、fbtee で翻訳する。表示の既定は日本語で、サーバーの HTML も最初のクライアント描画も日本語になる (`src/lib/LocaleContext.tsx`)。ほかの言語 (英語、簡体字中国語、韓国語、ベトナム語) は、選ばれたときだけ読み込む。

- 画面の文言は `<fbt desc="翻訳者への説明">Text</fbt>` で囲む。`placeholder` や `aria-label` などの文字列の属性には `fbtee` の `fbs('Text', '翻訳者への説明')` を使う。`desc` には、どの画面のどの部分かを書く (例: `Campaign: thousand cranes caption`)。
- 文言を足したり変えたりしたら、`vp run fbtee:prepare` で文字列を集め (`fbtee:collect` を含む)、 `translations/` の 4 つのファイル (日本語、中国語、韓国語、ベトナム語) を更新する。
- `"status": "new"` の項目を訳し、訳したら `status` を消す。`vp run fbtee:translate` (または `vp run fbtee:all`) を流す。
- `translations/` はコミットする。`src/translations/` の実行時のファイルは生成物で、git の管理外である。
- 言語を足すときは、`src/lib/AvailableLanguages.tsx`、`fbtee:prepare` のスクリプト、`.github/workflows/ci.yml` の `--locales` の直書き、`src/agent/context.ts` の `LANGUAGES`、`src/user/emailVerification.ts` の `MAIL` / `MAIL_LOCALES` に足す。保存した選択が無ければ、ブラウザの言語の中で最初に一致する言語を使い、どれも無ければ日本語のままにする。災害時に日本語を読めない人が切り替え方を探さずに済むため。
