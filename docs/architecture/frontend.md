# 画面の仕組み

`apps/web`（SPA と、`/api/*` を転送する画面の Worker）が、どう動き、どこに何があるかをまとめる。決めた理由の大もとは [ADR 0006](../adr/0006-spa-and-api-worker-layout.md) と [ADR 0007](../adr/0007-ui-components-approach.md) にあり、ここには ADR に書いていない約束と、コードのどこで守っているかを書く。

コードを書くときに守る約束は、[CLAUDE.md](../../CLAUDE.md) に1行ずつ残している。この文書はその説明で、見出しを変えるときは CLAUDE.md のリンクも直す。要件の ID（`S1` など）は[要件定義書](../requirements/zubatto-quiz.md)で引く。部屋の DO やメッセージの側の話は [backend.md](backend.md) にある。

## 全体の形

- 素の Vite の SPA（`index.html` + `src/main.tsx`）で、TanStack Router のファイルルートを使い、TanStack Query をルーターのコンテキストに置く。Tailwind CSS v4 のトークンは `src/styles.css` の `@theme` に書き、`tailwind.config.js` は使わない
- フォントは `@fontsource` から読む。こうすると CSP は `'self'` のままで済む
- `@/*` は `apps/web/src/*` を指す（ADR 0007）。別名を書くのは tsconfig の `paths` だけで、`tsconfig.json`（shadcn の CLI はこのファイルだけを読み、references は読まない）・`tsconfig.app.json`・`tsconfig.node.json`（`test/*.test.ts` が `@/` で src を読む）の3つに同じものを書く
- Vite と vitest は `@/` を `resolve.alias` でなく `resolve.tsconfigPaths: true` で解決する。`vite.config.ts` は `auxiliaryWorkers` で API の Worker も作るので、alias で `@` を `apps/web/src` に向けると、API の `@/` まで web を指してしまう。`tsconfigPaths` は、import する側のファイルから `tsconfig.json` の references をたどり、そのファイルを `include` する tsconfig の `paths` を使う。どの tsconfig にも入っていないファイルでは `@/` が解決されない。`vitest.config.ts` は `vite.config.ts` を読まないので、両方に書く
- 親のフォルダーのファイルは `@/` で読み、`../` は使わない。`apps/*/src/` では oxlint の `import/no-relative-parent-imports` が止める。同じフォルダーの `./` はよい。テストのコードはこのルールから外す。`src/` のテストが `test/` の道具（`fake-api` など）を読む import は `@/` で書けないので、`../../../test/...` のまま。`test/` から `src/` を読むときは `@/` を使う。`packages/*` と `tools/*` は相対パスのまま（ADR 0007）
- `src/` は層に分かれ、import の向きは `routes/` → `features/` → `shared/` → `api/`・`realtime/` の一方向にする。`components/ui` は `lib/`（`cn`）と自分のほかを読まない。`.oxlintrc.json` の `overrides` が、層ごとの `no-restricted-imports` で逆向きを止める。止めるのは次の import で、`../` は上の `import/no-relative-parent-imports` が止めるので、`@/` の形だけを書いている

  | 層                  | 読まないもの                                     |
  | ------------------- | ------------------------------------------------ |
  | `features/*`        | ほかの feature（`@/features/**`）、`routes/`     |
  | `shared/`           | `features/`、`routes/`                           |
  | `api/`・`realtime/` | `features/`、`shared/`、`components/`、`routes/` |
  | `components/ui`     | `lib/` と `components/ui` のほかのすべて         |
  - 2つの feature で使うものは `shared/` へ移す。feature の中は `./` で読む。feature の中にフォルダーを作ると `@/features/<自分>/…` も止まるので、そのときは feature ごとの上書きに分ける
  - 上書きは全体の `no-restricted-imports` を丸ごと置き換えるので、層の上書きには、全体の禁止（テストのコード・ストーリーと Storybook・`@base-ui/*`・`paths`）を書き写している。全体を直したら、4つの上書きも直す。上書きは後に書いたものが勝つので、テストのコードを外す上書きは最後に置く
  - `import/no-cycle` はリポジトリ全体で、読み合うモジュールを止める。`@/` も tsconfig の `paths` で解いてたどる
  - どれも `tools/docs-check/test/oxlint-layers.test.ts` が、一時フォルダーに設定の写しとわざと違反するファイルを置いて oxlint を走らせ、確かめる

- `src/routeTree.gen.ts` は、ルーターのプラグインが `vite dev`/`build` と vitest のときに作る。コミットする。oxfmt と oxlint は飛ばす。`src/routes/` の中のテストのファイルは `routeFileIgnorePattern` で外す。これは `vite.config.ts` と `vitest.config.ts` の両方に書く
- `vitest.config.ts` は `vite.config.ts` を読まない。Cloudflare のプラグインが Workers を起こしてしまうため
- React Compiler は公式の Rust 版（`oxc-transform-react`）を、`react({ compiler: reactCompilerOptions })` で動かす。設定は `react-compiler.ts` の `reactCompilerOptions` 1つにまとめ、`vite.config.ts`・`vitest.config.ts`・`.storybook/vite.config.ts` が読む。片方だけ変えると、本番とテストで違うコードが動くため
  - 前は Babel 版を使っていた。Rust 版が実験中だったためだが、[Oxc の文書](https://github.com/oxc-project/website/blob/main/src/docs/guide/usage/transformer/react-compiler.md)が「ready for production use」に変わり、本体も React の organization の [react/compiler](https://github.com/react/compiler) に移ったので替えた。`@vitejs/plugin-react` の README と型の説明には、まだ experimental と書いてある（どちらも 2026-12-24 に、`@vitejs/plugin-react` 6.4.0 と `oxc-transform-react` 0.164.0 で確かめた）
  - 変換がかかるのは画面の環境（`consumer` が `client`）だけで、同じ Vite で作る API と画面の Worker はメモ化しない
  - `panicThreshold: 'all_errors'` にする。既定の `none` では、描画中に ref を書くなど Compiler が読めない部品をエラーなしで飛ばす。ビルドもテストも通るので、メモ化が効かなくなったことが見えない。`all_errors` なら、その部品を読むビルドとテストが落ちる。何が読めないのかを調べるときは、`reportDiagnostics: true` にすると、`none` でも理由が警告に出る
  - `all_errors` が見つけるのは「読めない部品」だけで、Compiler が動いていないことは見つけない。`src/lib/react-compiler.test.tsx` は、既定値付きの props を持つ部品の描画回数で、この変換が vitest で動いていることを確かめる
  - `@vitejs/plugin-react` と `oxc-transform-react` は組で上げる。理由は [operations.md の「npm の依存の更新」](operations.md#npm-の依存の更新)にある
  - `useMemo`・`useCallback`・`memo` は手で書かない。Compiler は手書きのものも尊重するので残っていても動くが、残すと「書くべきなのか」が読み手に分からなくなる。計算し直さないことが大事な部品は、計算の回数をテストで確かめる（`JoinQrCode.test.tsx`。`encode` の回数を数える）
- DOM と Workers の型がぶつかるので、tsconfig を3つに分ける。`tsconfig.app.json`（DOM、`src/`）、`tsconfig.worker.json`（`src/server.ts` とそのテスト、Workers の型）、`tsconfig.node.json`（設定ファイルと `test/*.test.ts`）。ファイルを読むテストは `// @vitest-environment node` で node で動かし、`test/` に置く
- `vite dev` は `auxiliaryWorkers` で2つの Worker を両方動かす。API の Worker の設定は `api-worker.ts` が返し、`vite dev` のときだけ入口を Swagger UI を足した `apps/api/test/dev-entry.ts` に替える（[testing.md の「Swagger UI で HTTP API を試す」](testing.md#swagger-ui-で-http-api-を試す)）。`apps/web/wrangler.jsonc` か `src/server.ts` を変えたら、エディタの型を次で作り直す。`worker-configuration.d.ts` はリポジトリに入れず、`tsc` のスクリプトが毎回作り直す（[testing.md の「Workers のテスト」](testing.md#workers-のテスト)）

  ```sh
  pnpm --filter @zubatto-quiz/web run types
  ```

## XSS を防ぐ

回答者の秘密は localStorage に置く（[ADR 0004](../adr/0004-player-identification-and-reconnection.md)）。XSS が起きると、HttpOnly の cookie にしても、開いている WebSocket から本人として回答できてしまう。そのため、ここでは HttpOnly のかわりに、XSS そのものを起こさない対策で守る。

- CSP は `script-src 'self'` で、`apps/web/public/_headers` に書く。`apps/web/index.html` には、インラインのスクリプト・スタイル・イベントハンドラを置かない。`test/static-files.test.ts` が両方のファイルを確かめる
- `index.html` に書いたコメント（`<!-- -->`）は、`vite build` で消える（#448）。Vite は JS と CSS を minify するが HTML はしないので、そのままだと設計のメモがブラウザの Elements に出る。`strip-html-comments.ts` のプラグインが、Vite が `<script>` と `<link>` を差し込んだあとの HTML（`transformIndexHtml` の `order: 'post'`）から、コメントだけの行を行ごと消す。元の `index.html` のコメントは残し、`vite dev` では消さない（`apply: 'build'`）。E2E の `csp.spec.ts` が、`/` の応答の本文にコメントがないことを確かめる
- `_headers` が効くのは `vite build`/`vite preview`/デプロイだけで、`vite dev` では効かない。Worker の応答（`/api/*`）にも効かない。API の応答の `nosniff` と `no-store` は、API の Worker が付ける（[backend.md](backend.md#http-の守り)）
- 問題文もただの文字列として扱う。F5 は Markdown だったが、改行だけに変えた（#44）。`question.text` は JSX の文字としてそのまま描き、Markdown として読んだり、改行で `<br>` に分けたりしない。こうすると、利用者の入力が要素になることはない
- 改行は、`question.text` を出す要素にすべて付けた `whitespace-pre-line` で見せる。これは空白と改行の見せ方を決める CSS で、XSS を防ぐのは上の「文字のまま描く」ほう
- 利用者が入れた名前に、`innerHTML` のような API を使わない。oxlint が `dangerouslySetInnerHTML` と `innerHTML` のような DOM の API を断る

## 検索エンジンに載せない

本番の URL は公開されているが、検索から部屋の参加画面やログイン画面に来ても使い道がない。そのため、全ページを noindex にする（#284）。

- `apps/web/public/_headers` の `/*` に `X-Robots-Tag: noindex, nofollow` を書く。CSP と同じブロックなので、静的アセットの応答すべて（ない URL に返す SPA の `index.html`、画像、JS、CSS）に付く。`/*` のブロックを2つに分けない。`test/static-files.test.ts` は `/*` の行で分けて読んでいる
- `apps/web/index.html` にも `<meta name="robots" content="noindex, nofollow" />` を書く。ヘッダーを読まない経路への保険。そう書いたコメントは、ビルドで消える（[XSS を防ぐ](#xss-を防ぐ)）
- `/api/*` は Worker の応答なので `_headers` が付かない（ADR 0006）。API は JSON と WebSocket だけで、ページとして載ることはないので、付けない
- `robots.txt` の `Disallow: /` は使わない。クロールを止めると、クローラーが noindex を読めなくなり、ほかのサイトからのリンクで URL だけ載ることがある。`public/robots.txt` がないことも `test/static-files.test.ts` が確かめる
- `vite dev` では `_headers` が効かない。確かめるときは `e2e:serve` に `curl -sI` を送る

## 静的ファイルのヘッダー

CSP と noindex のほかに、`apps/web/public/_headers` の `/*` に次の2つを書く（#349）。どちらも静的ファイルの応答だけに付き、API の応答（`/api/*`）のヘッダーは API の Worker の全体の守りが付ける（[backend.md](backend.md#http-の守り)）。`test/static-files.test.ts` が確かめる。

- `Referrer-Policy: no-referrer`: 部屋の URL には部屋の ID が入る（S3）。画面から外へのリンクをたどっても、Referer に載せない
- `Permissions-Policy`: カメラ・マイク・位置情報・支払い・USB などの、使わない機能を切る。`clipboard-write`（参加の URL のコピー、`JoinUrlCard`）と `autoplay`（音）は使うので書かない。ブラウザが知らない機能の名前を書くとコンソールに警告が出るので、足すときは e2e:serve で確かめる

`no-referrer` のもとでも、画面の書き込みは API の Origin の確認（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）を通る。`fetch()` の既定の mode は `cors` で、Fetch の仕様では、mode が `cors` の要求には本当の Origin が付くためである。mode が `cors` でない要求（`<form>` の送信など）は、`no-referrer` のもとでは `Origin: null` を送るので、API に断られる。画面から API へは `fetch` だけで送り、フォームで直に送らない。

画面の Worker の `wrangler.jsonc` は `"preview_urls": false` にする。画面は `*.workers.dev` の URL で配るので `workers_dev` は切らないが、版ごとのプレビューの URL は画面と別のオリジンになり、Origin の確認とログインの戻り先（`BETTER_AUTH_URL`）に合わないので出さない。設定を変えたら `pnpm --filter @zubatto-quiz/web run types` を流す。

## 色の役割

色は、見た目の名前ではなく、役割の名前で選ぶ（`bg-primary`、`bg-card` など）。面は2つあり、同じ名前でも、面によって中身の色が入れ替わる。

```mermaid
flowchart TB
  P["部品<br/>（bg-primary と書く）"] --> L["明るい面<br/>（管理画面）"]
  P --> D["暗い面 .stage<br/>（ホストの進行と回答者の画面）"]
  L --> A["濃い色が当たる"]
  D --> B["明るい色が当たる"]
```

だから部品は、面の違いを知らなくてよい。面ごとの `variant` も作らない。暗い面にするには、画面の外枠に `.stage` を付ける。

選択肢の4色（`choice-1` など）や、最速正解者の色（`spotlight`）のような、このアプリだけの色は、どちらの面でも同じ（[一覧](../design/README.md#面で変わらない色)）。

- **文字と背景は 4.5:1 以上、枠などは 3:1 以上の明るさの差をつける。** 新しい色の組を作ったら、`test/contrast.test.ts` の表に足す
- **間違えた色の名前は、エラーにならない。** Tailwind は知らない名前を黙って捨て、色が抜けるだけになる

値は `styles.css`、どこに何を使うかは [docs/design/README.md](../design/README.md#トークンの一覧と使い分け) にある。

## 文字と余白とフォーカス

文字の大きさと余白も、役割の名前で選ぶ（`text-title`、`gap-cluster` など）。`text-lg` のような大きさの名前は使わない（`test/text-roles.test.ts` が止める。コメントに書いても当たる）。`text-stage-*` は画面の幅で伸びるので、投影する画面だけで使う（[一覧](../design/README.md#文字)）。

飾り文字（`font-numeral`・`font-logo`）は、投影の数字と順位、ロゴにだけ使う。ほかは本文の字体で、見出しは `font-bold` で太くする。

フォーカスの枠は、`styles.css` が全部の要素に同じものを出す。`components/ui/` の部品には書かない。下線のリンクや早押しのパネルなど、まだ部品になっていない所には、自分で枠を書いたものが残っている。スクリプトでフォーカスを移すだけの見出しには、枠を出さない `focus-target` を付ける。

**押したボタンが消えるときは、フォーカスを次の場所へ移す。** 放っておくと、読み上げソフトやキーボードの利用者が、今どこにいるか分からなくなる。

| 起きたこと                       | 移す人                                                    |
| -------------------------------- | --------------------------------------------------------- |
| 別のページへ移った               | `router.tsx`。移った先の見出しへ                          |
| 画面の中身が入れ替わった         | 新しく出た部品（`usePickUpDroppedFocus`）                 |
| 行き先が決まっている操作を押した | その画面（[ホストの進行](#ホストの進行とフォーカス)など） |

上の2つは、フォーカスが行き先を失ったときだけ移し、ほかの場所にあるフォーカスは奪わない。

## shadcn と cn

UI の部品は、shadcn/ui のひな形をもとにしている。shadcn/ui は、部品のソースを自分のリポジトリに写して使う道具で、写したあとは自由に直せる。

`cn`（`src/lib/tailwind.ts`）は、class をつなぎ、同じ性質のものが重なったら、あとのほうだけを残す関数。`styles.css` の `@theme` に、色と字体のほかの名前を足したら、ここにも足す。忘れると別の性質と取り違えて class が消えるので、テストが止める。

class の文字は、`className` か `cn`・`cva` の中に直接書く。定数に出すと、oxfmt が並べ替えない。

## UI の部品

ボタンや入力欄は `src/components/ui/` にある。画面はこれを使い、もとになっている Base UI を直接 import しない。土台を替えるときに、ここだけを直せば済むようにするため（[ADR 0007](../adr/0007-ui-components-approach.md)）。

| やりたいこと                 | 使うもの                                             |
| ---------------------------- | ---------------------------------------------------- |
| 操作のボタンを置く           | `Button`。大事さは `variant`、大きさは `size` で選ぶ |
| リンクをボタンの見た目にする | `<Link className={buttonVariants()}>`                |
| 入力欄を置く                 | `Field` の中に `Input` か `Textarea`                 |
| 知らせや内容を囲む           | `Card`。見出しと `role` は画面が書く                 |
| 戻せない操作の前に確かめる   | `ConfirmDialog`                                      |
| 成功を知らせる               | `notify()`。画面の上に数秒だけ出る（toast）          |
| 押した操作の失敗を知らせる   | `ActionError`。ボタンのそばに残る                    |
| 中身を読めなかったと知らせる | `LoadErrorCard`。中身の場所に出る                    |

- **送っているあいだのボタンには、`disabled` ではなく `pending` を渡す。** `disabled` にすると、押したボタンからフォーカスが外れてしまう。`pending` なら残り、二度押ししても送るのは1回だけ
- **失敗は toast にしない。** 消えると、何が起きたか分からなくなる
- **確かめるときも、画面は覆わない。** ホストが確かめているあいだも、残り時間が見えるようにするため。開いたら「やめる」の側にフォーカスする
- **つながっていないときに押した操作は、すぐに失敗させる。** 待たせておくと、つながったときに、忘れたころの操作が送られてしまう

部品を足すときは、`apps/web` で `pnpm exec shadcn add <名前> --view` を動かし、出てきたソースを見て手で写す。フォーカスの class と `transition-all` は外す。

## Storybook

props だけで見た目が決まる表示部品を、Storybook の autodocs（props の表とストーリーの一覧）で目録にする。手元で起動して見るもので、公開しない。振る舞いは部品のテストと E2E で確かめ、ストーリーは見た目の目録と煙テストにとどめる。play 関数、`@storybook/addon-vitest`、`@storybook/addon-a11y` は入れない。

- 起動は次のどちらか。`storybook:build` は `apps/web/storybook-static/` に書き出す（gitignore してある）

  ```sh
  pnpm --filter @zubatto-quiz/web run storybook
  ```

  ```sh
  pnpm --filter @zubatto-quiz/web run storybook:build
  ```

- ストーリーは部品の隣に `<部品>.stories.tsx` として置く（`components/ui/button.stories.tsx`）。書き方は CSF 3 で、`const meta = { component } satisfies Meta<typeof 部品>` と `StoryObj<typeof meta>` を使う。`preview.tsx` が全体に `tags: ['autodocs']` を付けるので、ストーリーごとには書かない
- `.storybook/main.ts` は `viteConfigPath` で `.storybook/vite.config.ts` を読み、`apps/web/vite.config.ts` は読まない。Cloudflare のプラグインが画面と API の Worker を立ち上げ、ルーターのプラグインが `src/routeTree.gen.ts` を書き換えるため。別の設定には、部品を描くのに要る `react()`・`tailwindcss()` と `resolve.tsconfigPaths` だけを写す。`react()` の `compiler` には本番と同じ `reactCompilerOptions` を渡し、本番と同じ変換のコードを見る。利用状況の送信（telemetry）は `core.disableTelemetry` で切っている
- 面（明るい・暗い）は、ツールバーの「面」（`globals.surface`、`admin` か `stage`）で切り替える。`preview.tsx` のデコレータが、`stage` のときだけストーリーを `.stage` の箱で包み、背景と文字の色を付ける。部品は面を variant に持たないので（[UI の部品](#ui-の部品)）、暗い面で見せたいストーリーはストーリーの中で包まず、`globals: { surface: 'stage' }` を書く
- 画面の大きさは、`preview.tsx` の `parameters.viewport.options` に名前で並べる。`variant` を持つ部品は、`mobile`（回答者画面、390×844）か `projector`（進行画面の投影、1920×1080）を `globals: { viewport: { value: 'mobile', isRotated: false } }` で選ぶ。docs のページはストーリーをページの中に描くので、大きさは当たらない
- 描いたときにフォーカスを動かす部品（`ConfirmDialog` など）は、meta に `parameters: { docs: { story: { inline: false, height } } }` を書き、docs のページではストーリーごとに iframe で描く。ページの中に並べると、最後のストーリーがフォーカスを取り、docs のページが下まで流れる（2026-11-08 に Storybook 10.6.6 で確かめた）。`height` は、いちばん高いストーリーが iframe に収まる値にする
- ストーリーに渡す順位・秒数・点は、部屋の DO が送る形（protocol の型）の固定の値で書き、ストーリーの中では数えない。データは部品のテストと共有せず、ストーリーごとに書く。テストは期待する文とデータが近くにある方が読みやすく、ストーリーは見せたい状態（長い名前、同点、0件など）に合わせて足せるため
- 残り時間を数える部品は、数える外側と描く内側に分けてあり（`AcceptingStage` と `AcceptingStageView`）、ストーリーは内側に `leftMs` と `bar` を固定の値で渡す。棒の `transitionMs` は0にして止める
- ストアを受け取る部品（`HostControls` の `sound`）には、ストーリーの中で `zustand/vanilla` の `createStore` で状態を止めたストアを作り、メソッドは `storybook/test` の `fn()` にして渡す。本物（`createSoundPlayer`）は AudioContext と localStorage で状態が変わり、絵が決まらないため
- 描いたあとにフォーカスを動かす props（`AnswerButtons` の `focusList`）は、ストーリーでは渡さない。フォーカスと読み上げは部品のテストと E2E で確かめる
- ストーリーは本番に入れない。次の3か所で止める
  - CSS: `src/styles.css` の `@source not` で、`*.stories.{ts,tsx}` と `.storybook` を外す。Tailwind は `@source` がなくても `apps/web` の下を読むので、`.storybook` も外さないと、デコレータの class が本番の CSS に入る（2026-11-07 に、外す前の `vite build` で確かめた）。Storybook は `.storybook/preview.css` から読み、そこで `styles.css` を import してから、2つを `@source` で足し直す。足し直すときはファイルのグロブ（`'./*.tsx'`）で書く。フォルダー（`'./'`）で書くと、外したものは戻らない（Tailwind 4.3.4）
  - import: `.oxlintrc.json` の `no-restricted-imports` が、本番のコードから `*.stories.*`・`@storybook/*`・`storybook` を読むのを止める。全体と層の上書きの両方に書き、`*.stories.*` と `apps/web/.storybook/**` は、テストのコードと同じく最後の上書きで柵から外す（`tools/docs-check/test/oxlint-layers.test.ts` が確かめる）
  - 画面のファイルの一覧: `test/screen-files.ts` はストーリーを外す。部品の使い方の例を、`text-roles.test.ts` が画面の class の使い方として数えないようにする
- 本番に入っていないことは、ストーリーと `preview.tsx` にだけある class（`mt-[1234px]` など）を一時的に足して `vite build` と `storybook:build` を動かし、`dist/client` に出ず `storybook-static` の CSS に出ることで確かめた（2026-11-07）。CI では `storybook.yaml` がビルドを確かめる。必須のチェックではない（[operations.md の「ルールセット」](operations.md#ルールセット)）
- `test/stories.test.tsx` が煙テスト。`test/story-files.ts` の `import.meta.glob` で `src` のすべてのストーリーを読み、`setProjectAnnotations(preview)` で Storybook と同じデコレータと globals を当てて、jsdom に1回ずつ描く。描くときに例外を投げないこと、デコレータの箱の中が空でないこと、`globals.surface` が `stage` のものだけが `.stage` の中に描かれることを確かめる。`make check` に入る
- `test/story-files.ts` の glob は、型引数を付けずに書き、型は `as` で付ける。vitest 5 の `fsModuleCache`（既定で有効）は、変換した結果を `node_modules/.vitest-cache` に残し、glob のすぐあとに丸かっこが続くファイルだけを外す。`glob<型>(…)` と書くと、そのときのファイルの一覧が残り、足したストーリーを煙テストが描かないまま通る（vitest 5.0.5 で確かめた、2026-11-08）。node で動く `test/story-files.test.ts` が、glob の結果とディスクのファイルの一覧がそろうことを確かめる
- 型は、`.storybook/main.ts`・`vite.config.ts` を `tsconfig.node.json`、ブラウザで描く `.storybook/preview.tsx`・`test/stories.test.tsx`・`test/story-files.ts` を `tsconfig.app.json` で確かめる。`test/story-files.ts` は node のテストからも読むので、`/// <reference types="vite/client" />` で glob の型を持ち込む

## 部屋の WebSocket

部屋とのやり取りは `src/realtime/` だけが受け持ち、ほかの画面のコードは WebSocket に直接さわらない。通信の相手が Go 版に替わっても、画面を直さずに済むようにするため。

```mermaid
stateDiagram-v2
  [*] --> connecting: 開く
  connecting --> open: つながった
  connecting --> reconnecting: つながらなかった
  open --> reconnecting: 切れた
  reconnecting --> open: つなぎ直せた
  open --> closed: つなぎ直しても無駄な理由で閉じられた
```

- **つなぎ直すのは、待てば直るときだけ。** 回線切れやデプロイなら、間を空けてつなぎ直す。別のタブで開かれたときや部屋が終わったときは、そこで止まる（`reconnect.ts`）
- **間は、試すたびに延ばし、端末ごとにばらつかせる。** 全員が一度に切れても、同じ瞬間に部屋へ集まらないようにするため
- **届いたメッセージは、protocol のスキーマで確かめる。** 形の違うものは捨てる

## 部屋のストア

届いたメッセージは、部屋ごとに1つのストア（zustand）に写し、画面の部品はそれを描くだけにする。どう写すかは、`room-store.ts` の `applyServerMessage` にまとめてある。部屋の状態の正本は部屋の DO にあるので、つなぎ直したときも、届いたものを写し直せば今の画面に戻る。

今の問題に関わるもの（選択肢、自分の回答、結果）は `question` にまとめ、次の問題が出たら丸ごと置き換える。前の問題へのメッセージが遅れて届いても、捨てる。

## 接続を開く場所

部屋の接続は、画面の移動と、押した操作で開け閉めする。`useEffect` では開かない。開発中の React は部品を2回作って確かめる（StrictMode）ので、すぐに捨てる接続まで部屋に届いてしまうため。

部屋の画面に入るとき、ルートの `loader` が接続の操作役（`player-room.ts`）を1つ作り、あとはこれが開け閉めする。

| いつ                 | 回答者の画面がすること                   |
| -------------------- | ---------------------------------------- |
| 画面を開いた         | 保存した秘密があれば、つないで参加に戻る |
| 「参加する」を押した | つないで、名前を送る                     |
| 画面を離れた         | 閉じる                                   |

名前を入れ終わるまでは、つながない。名乗らないままの接続は、部屋の DO がしばらくすると閉じるため。

## 回答者の参加

回答者の端末は、自分で作った「秘密」（長い乱数）を localStorage に持つ。画面を読み込み直しても、この秘密を送れば、同じ回答者として戻れる（[backend.md の「参加とつなぎ直し」](backend.md#参加とつなぎ直し)）。

つなぎ直さずに閉じられたら、理由によって、秘密を残すかと次の画面が決まる（`player-room.ts`）。

| 閉じられた理由                                 | 秘密 | 次の画面                         |
| ---------------------------------------------- | ---- | -------------------------------- |
| 名前がかぶった、前回の参加に戻れない           | 消す | 名前の入力                       |
| 満員、部屋がない、入る前に終わっていた         | 消す | 入れない理由                     |
| 参加した部屋が終わった                         | 消す | [部屋の終わり](#部屋の終わり)    |
| 別のタブで開かれた                             | 残す | 続きは別のタブで遊べるという案内 |
| 壊れたメッセージや、多すぎるメッセージを送った | 残す | 読み込み直しの案内               |

- **秘密は、つなぐ前に保存する。** 参加の返事が届く前に切れても、戻れるようにするため
- **部屋が終わったら消す。** もう使えないうえに、共用の端末に、どの部屋に入ったかが残るため。終わる前に離れて戻らなかった端末には残る（[受け入れたリスク](../security/threat-model.md#終わる前に離れた回答者の秘密が端末に残る)）
- **localStorage が使えない端末でも、参加はできる。** 秘密をメモリにだけ持つので、読み込み直すと戻れない。待機の画面でそれを知らせる

「参加する」を押すと画面ごと替わり、押したボタンは消える。替わった先の画面が、見出しなどでフォーカスを受け取る。

## 部屋の終わり

部屋が終わると、どこまで進んでいたかで、出すものを変える（`shared/results/room-end.ts`）。

| 終わったとき                           | 回答者の画面                                 |
| -------------------------------------- | -------------------------------------------- |
| 最終ランキングを出したあと             | 最終ランキングを残し、上に終わったことを出す |
| 最終ランキングの前                     | 終わったという知らせに替える                 |
| つながっておらず、あとで読み込み直した | 結果はもう見られないという知らせを出す       |

ホストの画面も同じ分け方で、最終ランキングを残すときは、下の操作の帯が終わったという知らせに替わる。

部屋の DO は、終わった部屋に戻ろうとした回答者にも、終わったことだけを伝えて閉じ、結果は返さない。最終の結果は、終わったときに開いていた画面にしか残らないので、画面を撮っておくよう案内する。

## 回答の画面

```mermaid
flowchart TB
  Q["問題文だけを出す"] -->|受付開始| A["選択肢を押せる"]
  A -->|押した| B["選んだものと時間を出し、締切を待つ"]
  A -->|押さずに締切| R["結果"]
  B -->|締切| R
```

- **回答時間は、端末で測る。** 選択肢が表示された瞬間から、押すまで。回線の速さで不公平にならないようにするため。途中で切れてつなぎ直した人は、切れていたあいだも数える
- **送るのは1回だけ。** 接続が切れていて送れなかったときは、押し直せる
- **ホストが出題をやり直したら、問題文だけの画面に戻る。** 前の回答は取り消され、もう一度押せる
- **残り時間が0になったら、すぐに押せなくする。** 部屋の締切の知らせは、遅れて届くことがある
- **押したボタンは消えるので、フォーカスを選択肢の一覧へ移す**

残り時間の数え方と棒（`shared/countdown/`）は、ホストの画面と共有する。結果からあとは、[結果の画面](#結果の画面)が受け持つ。

## 結果の画面

正解発表からあとの部品は `shared/results/` にあり、投影と回答者の画面で共有する。

| 段階       | 投影                          | 回答者の画面                     |
| ---------- | ----------------------------- | -------------------------------- |
| ① 正解発表 | 選択肢ごとの人数とコメント    | 自分の正誤と得点、次の目標       |
| ② 最速正解 | 最速の3人を画面いっぱいに出す | ① の下に小さく足す               |
| ③ 途中経過 | 上位10人                      | 上位10人。自分の行を目立たせる   |
| 最終       | 全員の順位                    | 全員の順位。自分の行を目立たせる |

- **順位・得点・時間は、届いた値をそのまま出す。** 画面で計算すると、投影と回答者の画面で食い違うことがある
- **秒は、scoring の `formatSeconds` で書く。** 別の書き方を作ると、画面ごとに桁がずれる
- **最後の2問は、順位を伏せる。** ③ と、② の「一番順位を上げた人」は出さない。① の「次の目標」は、残りで取れる点に替える（[順位の見せ方](../design/README.md#順位の見せ方)）
- **大きさは `variant` で選ぶ。** `projector` は画面の幅で伸び、`mobile` は固定。`mobile` では `md:` の class を使わない。PC で開くと、狭い列の中でも効いてしまうため

## ページタイトル

- どのルートも `head: () => pageTitle('<画面名>')` を書く（`src/lib/page-title.ts`、「<画面名> | ズバクイ」）（#109）。`__root` が `<HeadContent />` を描き、既定は `pageTitle('ページが見つかりません')` にする。ない URL はこれを出す（入口は「はじめに」）。いちばん内側のルートのタイトルが勝つ
- `beforeLoad` で `notFound()` を投げる経路（部屋の2つ）は、`head: pageTitleUnlessNotFound('<画面名>')` にする。TanStack Router は notFound の経路の `head` も呼ぶので、`pageTitle` のままだと 404 の画面に「クイズに参加」が付く。`match.status` が `'notFound'` のときはタイトルを返さず、`__root` のものを残す（#339）
- タイトルには、部屋の ID、回答者の名前、問題セットの名前を入れない（S3）
- React 19 は、ルートの `<title>` を `index.html` の `<title>` より前に入れる。`index.html` のほうは、JavaScript が動く前の代わりとして残る
- ルートのテストは `document.title` を `waitFor` で確かめる。`csp.spec.ts` は、`HeadContent` がインラインのスクリプトやスタイルを足さないことを確かめる

## ホストの部屋

ホストは、一覧で部屋を作り、待機、進行、最終ランキングと進める。

```mermaid
flowchart TB
  A["問題セットの一覧"] -->|部屋を作る| L
  subgraph R["進行の画面"]
    L["待機<br/>（QR と参加者）"] -->|第1問を出す| P["出題から結果まで"]
    P -->|最後の問題のあと| F["最終ランキング"]
  end
```

画面を離れても、一覧の「進行中の部屋」から、その部屋の今の段階に戻れる。

- **進行の画面を離れる前に、確かめを出す。** 進行中に誤って戻るのを防ぐため。離れても部屋は開いたまま（[ADR 0018](../adr/0018-list-open-rooms-in-d1.md)）。つなぎ直しているあいだと、部屋が終わったあとは出さない
- **待機画面は、投影でスクロールなしの1画面に収める。** 会場の全員が最初に見て、QR を読む画面なので、QR をいちばん大きくする。50人が入っても収まることを、E2E で測っている
- **部屋を作る応答を待つあいだに一覧を離れたら、できた部屋へは移さない。** 自分で離れた人を連れ戻さないため

画面は `features/host/HostPage.tsx`、一覧の側は `features/admin/` の `CreateRoomButton.tsx` と `OpenRoomList.tsx` にある。

## ホストの進行とフォーカス

画面の下の帯に、操作のボタンを出す。次へ進む操作は、今の段階で押せるものだけにする。押せるかどうかは、部屋の DO と同じ `packages/protocol` の規則で決めるので、画面とサーバーで食い違わない。

やり直しと終了は、帯の中で確かめてから送る。ブラウザの `window.confirm` は、残り時間と受信まで止めてしまうので使わない。

操作を送ると段階が変わり、押したボタンは消える。何もしないとフォーカスが行き先を失うので、次のように移す。

| 起きたこと                                 | フォーカスの行き先             |
| ------------------------------------------ | ------------------------------ |
| ホストの操作で段階が変わった               | 新しい段階の見出し             |
| 時間切れや、別のタブの操作で段階が変わった | 動かさない                     |
| 離れる確かめで「進行に戻る」を押した       | 今の段階の見出し               |
| 部屋を終えた                               | 「この部屋は終わりました」の文 |

**目立つボタンには移さない。** Enter を続けて押したときに、正解発表を見せないまま次へ進んでしまうため。

コードは `features/host/` にあり、押せる操作は `host-commands.ts`、帯は `HostControls.tsx`、フォーカスは `HostPage.tsx` が受け持つ。

## 締切の予備のタイマー

締切は、部屋の DO が自分のタイマーで行う。このタイマーは遅れることがあるので、ホストの画面も残り時間を数え、0になったら締切を送る。

ホストの画面は、受付開始が届いてから数え始めるので、部屋の DO より早く締め切ることはない。接続が切れたらタイマーを捨て、つなぎ直したあとに届く残り時間で置き直す（`host-room.ts`）。

## 音

効果音は、ファイルを使わず、ブラウザの Web Audio で作る（`shared/sound/`）。

```mermaid
flowchart TB
  M["届いたメッセージ"] --> C["鳴らす音を決める<br/>（sound-cues.ts）"]
  C --> P["鳴らす<br/>（sound-player.ts）"]
  G["画面のどこかを押す"] -->|音を出せるようにする| P
```

- **音は、メッセージが届いたときに鳴らす。** 画面の描画には結びつけない。つなぎ直したときに送り直されるメッセージでは鳴らさない。過ぎた音が、まとめて鳴ってしまうため
- **ブラウザは、利用者が何か押すまで音を止めている。** だから、画面を押すたびに、鳴らせる状態にする。端末の都合で止まっても、次に押せば戻る

## ホストのログイン

- `src/api/auth-client.ts` が、Better Auth（`better-auth/client`）を import する唯一のファイル。Go へ作り直すときは、このファイルだけを置き換える。出すのは `fetchHostSession`、`githubSignInUrl`、`signOut`
- `githubSignInUrl` は `errorCallbackURL: '/login'` を送る。そのため、許可リストで断られると `/login?error=host_not_allowed` へ戻る。jsdom は移動できないので `disableRedirect` を使い、呼ぶ側が `location.assign` する
- クライアントは `customFetchImpl` で、呼ぶたびに全体の `fetch` を引く。そうしないと、テストで差し替えた `fetch` が使われない
- ログインを始めるのは `src/shared/auth/` の `useGithubSignIn`（hook）と `GithubSignInButton`（GitHub のマーク付きの `Button`）。ログインの画面と入口が使う（feature 同士は import できないので shared に置く）。始められなかったときは `startError` に入れ、文は呼ぶ側が出す（ログインの画面は誤りのカード、入口は `ActionError`）
- URL を受け取るまでのあいだに別の画面へ移ったら（部品が消えたら）、届いた応答では GitHub へ移らない。`await` のあとに `mounted` の ref を確かめる
- GitHub へ移ったあと「戻る」で bfcache からページが戻ると、`starting` が残ってボタンを押せなくなる。そのため `pageshow` の `persisted` で戻す。jsdom の `location.assign` は上書きできない（`vi.spyOn` は Cannot redefine property になる）ので、テストは `vi.stubGlobal('location', …)` で差し替える
- 入口（`routes/index.tsx`）の `loader` も `hostSessionQueryOptions` を読むが、「GitHub でログイン」と「問題セットへ」を出し分けるためだけ。`.catch(() => null)` で包み、読めなくてもログインしていないとして入口を出す。ログイン済みでも `/admin` へは移さない
- `routes/admin/route.tsx` の `beforeLoad` は `requireHost`（`src/shared/auth/require-host.ts`）。`queryClient.query(hostSessionQueryOptions)`（`src/api/host-session.ts`）を呼び、セッションがなければ `redirect({ to: '/login' })`。ホストだけのルートでは、これを使い回す
- キャッシュしたセッションは信じない（既定の `staleTime: 0` で毎回読み直す）。そのため、ほかのタブやサーバーで終わったセッションのまま `/admin` の中を移り、キャッシュした一覧を見ることはできない。`/login` の `beforeLoad` も同じことをし、ログイン済みのホストを `/admin` へ送る
- ログアウトは `queryClient.clear()` を呼ぶので、セッションも一覧も残らない
- この確かめは画面を隠すだけで、データを守るのは API の `requireHost`（S1）
- TanStack Query 5.104 は `fetchQuery`、`prefetchQuery`、`ensureQueryData` を非推奨にし、`queryClient.query(options)` に置き換えた（先読みには `.catch` を足し、ensure には `staleTime: 'static'` を使う）。`fetchQuery` と同じく、`query` は options に `retry` がなければやり直さない

## ホストの管理

- `/admin/hosts`（`src/routes/admin/hosts.tsx` と `src/features/hosts/`）は、管理者が許可リストを見て、GitHub のユーザー名でホストを足し、外す画面（ADR 0013、#293）。HTTP は `src/api/hosts.ts`（`/api/admin/hosts`）と `src/api/me.ts`（`/api/me`）が呼び、応答は protocol のスキーマで読む（ADR 0011）
- `beforeLoad` は `requireAdmin`（`src/shared/auth/require-admin.ts`）。親の `/admin` の `requireHost` のあとに動き、`queryClient.query(meQueryOptions)` で移るたびに読み直す。管理者でなければ `/admin` へ、401 なら `/login` へ移し、それ以外の失敗は投げてエラーの画面を出す。これは画面を隠すだけで、守りは API の `requireAdmin`（毎回 D1 を読む）
- 上の帯（`AdminLayout`）のロゴは入口（`/`）へのリンクにする。帯の下の段（`<nav aria-label="管理画面">`）には、どのホストにも「問題セット」と「使い方」のリンクを出し、`useQuery(meQueryOptions)` で読んで管理者にだけ「ホストの管理」を間に足す。読めないあいだと失敗したときは出さない。「使い方」は管理画面の外へ出るので最後に置く。いまの画面のリンクには TanStack Router が `aria-current="page"` を付ける。「問題セット」は `activeOptions: { exact: true }` にし、`/admin/sets/…` では印を付けない。`features/hosts` は `features/admin` を読まず、帯からは `<Link to="/admin/hosts">` だけでつなぐ
- 一覧は足した順（API の順）。見出しは `note`（足したときの GitHub の名前）で、コマンドで足してメモがなければ、薄い色の「メモなし」。GitHub の名前は変えられるので、どの行にも「GitHub ID ○○ / 足した日」を添える。日は日本の時刻で、年も出す。管理者の行には「管理者」の印を出し、外すボタンは出さない。読んでいる管理者自身の行（API の `isYou`、#383）には、見出しの中に「あなた」の印を出す。見出しで移る読み上げでも名前と一緒に読まれるよう、見出しの外には置かない。自分の行はメモがないこと（コマンドで足した最初の管理者）が多く、「メモなし」だけでは見分けられないため。形は最終ランキングの「あなた」（`shared/results/RankRow.tsx` の `MeChip`）にそろえるが、結果の画面の部品なので読まずに、行がカードの上にあるぶん色を反転させて `bg-primary`・`text-primary-foreground` にする。自分かどうかを画面で比べないのは、画面が自分の GitHub ID を持たず、名前やメモでは外れるため
- 追加のフォーム（`AddHostForm`）は、`normalizeLogin` で前後の空白を除き、先頭の `@` を1つ外し、そのあとの空白（`@ octocat`）も除いてから、protocol の `githubLoginSchema` で確かめる。GitHub のページは名前を `@octocat` と出すため。送るのはこの整えた値そのもので、スキーマは確かめるだけ。欄を空にするか・誤りを出すかは、この値と送った名前を比べて決めるので、2つは同じ関数から出す。誤りは直す場所で出し分ける
  - 入れた名前で直せるもの（空、形の誤り、GitHub にいない 404、もういる 409）: `Field` の `error`（欄の下）。入れた名前は残す
  - やり直せば通るかもしれないもの（GitHub が答えない 502、通信の失敗、401 など）: ボタンのそばの `ActionError`。502 は本文の `code`（`github_unavailable`）を見て、「少し待ってから」と添える
- 外すときは、行の中の `ConfirmDialog` で「その人のログインが切れ、進行中の部屋も進められなくなります。作った問題セットもすべて消えます。元に戻せません。」と添える。API はその人の `user` の行ごと消し（cascade で問題セットも消える）、足し直しても問題セットは戻らない（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)）
- 成功（足した、外した）は `notify` の toast で知らせる。名前は GitHub が返した書き方（`note`）で、メモがなければ GitHub ID で出す。タブのタイトルは「ホストの管理」で、名前は入れない（S3）
- mutation の後始末で一覧を読み直すのは、サーバーの一覧が画面とずれたと分かるときだけ（足せた、外せた、外すときの 404、足すときの 409）。401 などで読み直すと、一覧の場所にも同じ誤りが出て、外すときは行ごと消えて誤りとフォーカスも流れる。問題セットの一覧の「消す」も同じにする。タブに戻ったときやつなぎ直したときの TanStack Query の読み直し（`refetchOnWindowFocus`・`refetchOnReconnect`）は残す。別のタブや別の管理者の変更を一覧に出すためで、セッションが切れていれば、一覧の場所に「ログインが切れました」とログインし直す導線が出るのは正しい知らせ
- 足せたら欄を空にするのは、欄の値（整えたもの）が送った名前のままのときだけ。送っているあいだに打ち替えた名前は、まだ送っていないので残す
- 欄の下の誤りも、いまの欄の名前についてのものだけを出す。形の誤りは打ったら消し、API の誤り（404・409）は、送った名前（mutation の `variables`）が欄の値（整えたもの）と同じときだけ出す。送っているあいだに打ち替えたあとで届いた誤りも出さない。ボタンのそばの `ActionError` は、次に押すまで残す
- テストの偽の API（`test/fake-api.ts`）は `isAdmin`・`hosts`・`selfGithubUserId`・`githubUsers`・`githubUnavailable` を受け取る。一覧では、`selfGithubUserId` の行にだけ `isYou: true` を付ける（渡さなければどの行も自分でない）。管理者でなければ `/api/admin/*` は 403 `forbidden` を返す。e2e の `loginAsHost(context, { admin: true })` は管理者のホストでログインし、`a11y.spec.ts` がこの画面を両方の幅で調べる。e2e では GitHub に問い合わせないよう、足す操作は形の誤りまでにする

## 問題セットの編集

- HTTP の呼び出しは `src/api/` に置く。`question-sets.ts` と `rooms.ts` は、`request.ts` を通して `/api/question-sets` と `/api/rooms` を呼び、応答を protocol のスキーマで読む。2xx 以外は `ApiError(status, code)`（`errors.ts`）を投げる。`code` は本文の `error`（protocol の `httpErrorSchema`）で、`safeParse` で読めたときだけ入り、csrf() の 403 のように本文が JSON でない応答では `null`。`questionSetsQueryOptions` は 4xx をやり直さないので、401 ならすぐに「ログインが切れました」を出す。やり直しの決まり（`retryUnlessClientError`）は `request.ts` にあり、どの `queryOptions` も `retry` にこれを渡す
- 一覧の「問題セットを作る」は、`/admin/sets/new` への `<Link>`（`buttonVariants()`）で、何も保存しない。サーバーは空のセット（0問や空の値）を受け付けないので、保存前の新規は画面の中だけで持ち、API は変えない。作らずに離れても、一覧に仮のセットは増えない。`/admin/sets/new` は静的な経路なので、TanStack Router は `$setId` より先に一致させる（index > 静的 > 動的。2026-11-14 に確かめた）
- `/admin/sets/new` は何も読まず、`QuestionSetEditor` に `initial={undefined}` を渡す。下書きは `emptyDraft()`（名前は空、`newQuestion` の1問）から始まり、見出しとタイトルは「問題セットを作る」
- 編集画面（`/admin/sets/$setId`）の loader は、`questionSetQueryOptions(setId)` を読む（訪れるたびに新しく読む）。ルートには `gcTime: 0` を付け、読み終えてから画面を出す。TanStack Router は離れた match を `gcTime`（既定 5 分）のあいだ持ち、開き直すと古い loaderData で先に画面を出して、裏で読み直す（`staleTime` や `shouldReload` を変えても、裏で読む扱いは変わらない）。ほかの画面は `useQuery` で読むので古くならないが、編集画面だけは loaderData を下書きへ1回だけ写すので、保存する前の内容から編集を始めてしまう。router 全体の `defaultStaleReloadMode: 'blocking'` にしないのは、一覧やホストの管理まで移るたびに待つようになるため。`gcTime: 0` で消えるのは Router の match だけで、Query の取得は止まらない。`queryClient.query()` は実行中の同じキーの取得に合流するので、読み終える前に離れて開き直すと、そのあいだに別のタブで保存した分を拾えない。そのため loader は、`cancelQueries`（`exact: true`）で残っている取得を取り消してから `query()` を読む（初めて開くときはまだデータがなく、`cancelRefetch` は効かない）。回帰テストは、同じ router のまま一覧を経て開き直す（router を作り直すと、ページの読み込み直しと同じでキャッシュを通らない）。ルートの `errorComponent` が `LoadErrorCard` で 401/404 を出す。`QuestionSetEditor`（`setId` を key にする）は、loader のデータから下書きを1回だけ作る（`useReducer` の初期化の関数で、`initial` がなければ `emptyDraft()`、あれば `draftOf`）
- 名前・問題文・選択肢には、入れる値の例を `placeholder`（「例: 2026 内輪クイズ」「例: 部長の十八番は？」、選択肢は番号ごとに「例: 演歌」…）で出す。placeholder は名前の代わりにならないので、選択肢の欄は `aria-label` の「選択肢N」のまま。文字の色は `muted-foreground` で、欄の背景の `card` に 4.5:1 以上（`test/contrast.test.ts` の組）
- 下書き（`question-set-draft.ts`）は `QuestionSetInput` ではない。`correctIndex` は `null`（まだ正解を選んでいない）でもよく、制限時間は入力欄の秒の文字列。選択肢のコメント（`choiceComments`）は、欄を閉じていても、いつも `choices` と同じ長さで持つ。`draftOf` で読み込み、`addChoice`・`removeChoice` で選択肢と一緒に動かし、`validateDraft` が送る（前後の空白を除いて全部空なら送らない）。下書きで落とすと、問題を入れ直す保存（PUT）でコメントが NULL に戻り、名前だけ変えても消える。欄を開いているかは `commentsOpen` で持ち（保存しない）、`draftOf` はコメントが1つでもある問題だけ開いておく
- 編集はすべて純粋な関数 `editorReducer` を通す。選択肢が2〜4個、問題が1〜100問の外に出る編集には、同じ状態を返す
- `validateDraft` は protocol の `questionSetSchema` を動かし、問題の場所（`'questions.1.correctIndex'`）ごとに日本語のメッセージを1つ当てる。自分では決まりを持たない
- エラーは最初に保存を押したときから出し、そのあとはホストが打つたびに直す。誤りがあれば、どちらのボタンでも送らず、移らない
- 誤りで止めたときは、`flushSync` で誤りを描いてから、純粋な関数 `firstErrorFocus` が選ぶ欄へフォーカスを移す（#334）。画面の上から最初の誤りで、名前、各問の問題文・選択肢（選択肢ごとに欄、そのコメントの順）・正解・制限時間の順。正解の誤り（と選択肢の数の誤り）はまとまり（`fieldset`）の説明なので、その問題の最初のラジオへ移す。欄の誤りは `aria-describedby` でつながっているので、移った先で読まれ、そのまま直せる。帯の要約（`role="alert"`）は今のままで、要約をリンクの並びにはしない。描く前に移すと、説明がまだヒントのままで読まれる
- 編集の操作も、純粋な関数 `focusAfter(draft, action)` が行き先を決める。足したら足した欄（問題は問題文、選択肢はその欄）、消したら同じ位置に来たもの（最後なら1つ前。問題は見出しの `h2`、選択肢は欄）、並べ替えたら動いた問題の押したボタン（端に着いて押せなくなったら反対のボタン）、コメントの欄を開いたら最初のコメントの欄、閉じたら開け閉めのボタン。問題を消したあとを「この問題を消す」にしないのは、Enter を続けて押すと次の問題まで消えるため。並べ替えでは、React が `<li>` の DOM を動かすので、押せるボタンのままでもフォーカスが外れる。行き先は位置ではなく問題の `key` で指す（`EditorFocus`）。`QuestionSetEditor` は、行き先があるときだけ `flushSync(() => dispatch(action))` で描いてから移し、欄に打つ操作では `flushSync` を通さない。`Field` は id を自分で作るので、欄は ref で持ち、`QuestionEditor` が React 19 の `ref` で `focus(field)` を出す
- 選択肢の行は2列の grid（番号の丸、欄）で、「正解」と「消す」は md 未満では欄の下の段（左に正解、右に消す）、md からは3列目に置く。390 px でも欄が行いっぱいに広がり、入れた値を読める。2段になるぶん、md 未満では選択肢の間を段の間より広げる。選択肢の誤りとコメントの欄は、grid の中で `col-start-2` にする。前の段の2列目が埋まっていれば次の段へ送られるので、md 未満では「欄 → 正解・消す → 誤り → コメント」、md からは欄の下に「誤り → コメント」と並び、3列目の下は空く。コメントを正解・消すより上に置かないのは、選択肢の欄が2つ並んだように見えるため
- 選択肢のコメント（F20）は、問題ごとのボタンで欄を開く。書く人は少ないので、欄をいつも出すと、スマホでは選択肢1つが3段になり、ふだんの問題作りが重くなる。ボタンは「選択肢を追加」の横（legend の行は fieldset の名前なので置けない）。閉じているときは破線の outline の「選択肢にコメントを書く」、開いたら「この問題を消す」と同じ link＋`text-destructive` の「コメントをすべて消す」。1つの `Button` の中身を入れ替えるので、押したあともフォーカスは同じ要素に残る
- 閉じると、reducer の `toggleComments` がコメントを全部空にする。隠したまま保存され、知らないうちに投影に出ることがないようにするため。閉じているときはいつも空なので、閉じた問題にコメントの誤りは出ない。書いたものがあれば（`hasChoiceComments`。空白だけは書いていないのと同じ）、ボタンと置き換えて `ConfirmDialog`（「選択肢のコメントを消しますか？」、確定「コメントを消す」、取り消し「残す」）を出す。「残す」に初めからフォーカスし、戻るとボタンへ戻す（`useConfirm`）。確定では `confirm.close()` を先に呼んでから `toggleComments` を送る。送る側の `flushSync` で両方が一度に描かれ、戻ったボタンへフォーカスを移せる
- コメントの欄は2行の `Textarea`（中身に合わせて伸びる）で、名前は `aria-label="選択肢Nのコメント"`。欄の下の右に字数の目安（「12/40」）を出す。数えるのは protocol の `choiceCommentLength`（前後の空白を除いたコードポイント。絵文字も1字）で、スキーマと同じ関数を使う。目安は `aria-describedby` でつなぐだけで live region にはせず、打つたびには読み上げない。誤りがあれば、誤りと目安の両方を説明にする
- `validateDraft` の文言は、コメントでは issue の `code` で分ける。改行や制御文字は regex の `invalid_format`、長さは refine の `custom` で、どちらも `too_big` にはならない
- 保存のボタンは「保存する」（編集画面に留まる）と「保存して一覧へ」（`/admin` へ移る）の2つ。送る PUT は同じで、違いは保存できたあとに移るかどうかだけ。書き終えて一覧で部屋を作る流れが本筋なので、「保存して一覧へ」を主（`default`）にし、「保存する」は `outline` にする。2つのボタンは1つの箱に包み、折り返してもボタンの間では割れないようにする。lg 未満では状態の文を上の段に、ボタンを幅を分け合って下の段に置く（同じ帯に出る `ConfirmDialog` と同じ形と切り替えの幅）
- 保存の流れは `use-question-set-save.ts` の `useQuestionSetSave({ setId, draft })` が持つ。mutation、最後に保存できた下書き（`savedDraft`）、保存先の ID（`savedId`）、`dirty`、`useBlocker` をまとめ、`save(input, intent)` を返す。画面は `validateDraft` を通した `input` だけを渡す
- `savedId` がなければ作り（`createQuestionSet` で POST）、あれば書き換える（`saveQuestionSet` で PUT）。作れたら、移る前に `savedId` を入れる。置き換えて移る先の loader を待つあいだにもう一度押されても、2つ目を作らず PUT するため
- `/admin/sets/new` にいるあいだ（`setId` が `undefined`）は、「保存する」で `/admin/sets/$setId` へ、「保存して一覧へ」で `/admin` へ、どちらも `replace` で移る。戻る操作で空の作成画面に戻らないため。保存のあいだに打った分で確かめが出て「編集に戻る」を選んでも、押し直せば移れる
- 作った先の編集画面は作り直され、押した「保存する」は消える。そこで `navigate` の `state: { focusSave: true }`（`router.tsx` で `HistoryState` を拡張した）を付け、移った先の `QuestionSetEditor` が `useLayoutEffect` で「保存する」にフォーカスする。続けて書け、もう一度押しても PUT するだけ。history state は再読み込みでも残るので、再読み込みしたときも「保存する」にフォーカスが行くが、害はないので受け入れた
- toast は、作ったら「「名前」を作りました」、書き換えたら「「名前」を保存しました」
- 保存して移るあいだ（移った先の beforeLoad と loader が読んでいるあいだ）も、元の編集画面は残る。そこで打った分は、保存済みとして移り始めたあとなので、確かめも出ずに消える。そのため、ルーターの `status` が `pending` で、行き先（`state.location.pathname`）がこの画面の match の `pathname` と違うあいだは、`<main>` と保存の帯を `inert` にして打てなくする。保存せずに離れるときも、打った分は消えるので同じにする。`pending` だけで決めないのは、移った先の新しい編集画面も、描いた時点ではまだ `pending` を読み、自分まで `inert` になるため。ブラウザは `inert` の中へフォーカスを移せないので、`focusSave` も画面を移ったあとの見出しへのフォーカスも黙って失敗する。jsdom は `inert` でも `focus()` できるので、テストは `onRendered` の時点で新しい画面が `inert` でないことを確かめる（#334）。`pendingComponent` は `pendingMs`（既定 1 秒）までは出ないので使わない
- 「保存していない」は `draft !== savedDraft`（reducer はいつも新しいオブジェクトを返す）。`useBlocker`（`shouldBlockFn` の形で、`disabled` で切り替える）と `beforeunload` が、離れる前に確かめる
- 保存できたら、`flushSync(() => setSavedDraft(sent))` で描いてから `notify` し、`'list'` なら `navigate` する。`useBlocker` は `disabled` を effect の中で読むので、ただの `setSavedDraft` のあとにすぐ移ると、まだ `dirty` の登録のまま止められ、確かめが出る。`flushSync` の同期の更新では、React が commit の最後に effect まで流す。`navigate({ ignoreBlocker: true })` は使わない。`sent` は送ったときの下書きなので、保存のあいだに打った分は `dirty` のまま残り、「保存して一覧へ」でも確かめが出る。`ignoreBlocker` だとその分が黙って消える。`use-question-set-save.test.tsx` がこの順序を確かめる（`flushSync` を外すと落ちる）
- 保存できたことは toast（「「名前」を保存しました」）だけで知らせ、保存の帯には出さない。帯に `role="status"` の文も出すと2回読まれる。帯に残すのは、直すところ・「保存しています…」・失敗（`ActionError`）・「保存していない変更があります」。`Toaster` は `__root` にあるので、一覧へ移っても toast は見える
- 管理画面の中を移るときの確かめは、保存の帯の中身を `ConfirmDialog` に入れ替えて出す（モーダルにしない）。開いたら「編集に戻る」にフォーカスし、戻ったら開く前にフォーカスのあった要素へ戻す。キーボードやスクリーンリーダーでリンクを押したときは、そのリンクへ戻る。macOS の Safari は、マウスで押したリンクにフォーカスを移さないので、直前まで打っていた入力欄へ戻る。押したリンクを別に覚えることはしない。フォーカスの位置に頼る人はどのブラウザでもリンクへ戻り、マウスの人には打っていた欄へ戻るのも「編集に戻る」として自然なため。ブラウザの「戻る」で止めたときは、押したリンクがそもそもない
- 問題の React の key は `newQuestionKey()` で作り、`addQuestion` のアクションで渡す。こうして reducer を純粋なままにする

## 読み上げ

- `components/a11y/`（#110）: `__root` がいつも `Announcer` を描く。`aria-live="polite"` と `assertive` の領域が1つずつで、`sr-only`、`aria-atomic`、`role` なし。そのため、`getByRole` で見える `role="status"` の箱とぶつからない
- 文と一緒に出てくる画面には、`role="status"` を付けない。`useAnnouncement(message, politeness)` で文を渡す。これは文が変わったときに `announce` を呼ぶ effect
- `announce` は領域を空にし、`ANNOUNCE_DELAY_MS`（100 ms）あとに文を入れる。React は同期の2回の set を1回の描画にまとめるので、同じ文がもう一度読まれないため
- `useAnnouncement` は、文が変わるか部品が消えたら、前の文を取り下げる（`withdraw`。#334）。まだ入れていなければ入れるのをやめ、入っていれば空にする。ほかの部品があとから渡した文は残す。見分けるのは文面ではなく、`announce` が渡すたびに振って返す番号。文面で見分けると、2つの部品が同じ文を渡したときに、先の部品が消えるとあとの部品の文まで消える。領域は目に見えないので、残すとスクリーンリーダーで下まで読んだときに、前の画面の文（部屋から一覧に戻ったあとの「部屋につないでいます…」、締切のあとの「…締切を待っています」）に当たる。経路を移ったときに領域をまとめて空にする形はとらない。移った先の画面が描いたときに渡した文まで消してしまい、回答者の画面の中の入れ替わり（経路は変わらない）も直らないため。消える前に入れていなかった文は読まれずに終わるが、次の画面がもう見えているので読まなくてよい
- 閉じた画面、最終順位のあとの帯、`replaced` は assertive にし、ほかは polite にする
- `useConnectionAnnouncement`（`shared/connection/use-connection-announcement.ts`。どちらの接続のお知らせも使う）は、`reconnecting` のあとだけ「つながりました」と言う
- つなぎ直しているあいだの重ね表示は、`ReconnectingOverlay`（`shared/connection/ReconnectingOverlay.tsx`）を2つのお知らせで共有し、`variant` で大きさを変える。中身を `inert` の箱に入れて薄くし、上に回る印と文の帯を重ねる。文は呼ぶ側が渡し（ホストには「進行の操作は、つながってからできます」が付く）、部品は `role="status"` も読み上げも持たない。同じ文は `useConnectionAnnouncement` が渡す
- `ConnectionNotice`（回答者）と `HostConnectionNotice`（ホスト）は1つにしない。閉じたときの文が相手ごとに違い（回答者は `replaced` と部屋の終わり方3通り、ホストは `room_not_found` と一覧へ戻るリンク）、最終ランキングのあとの扱いも違う（回答者は中身の上に帯を出し、ホストは `HostPage` が操作の帯を `HostEndedBar` に差し替える）。1つにすると、ホストかどうかの分かれ道が部品の中に増えるので、見た目が同じ重ね表示だけを部品にした
- `shared/status/` の2つの画面は、進行画面と回答者画面で共有し、`variant` で大きさを変える。つなぎの `StatusScreen`（「部屋に入っています…」「結果を集計しています」など）は自分で `useAnnouncement` を呼ぶ。落ちたフォーカスを文で拾ったときは、領域には渡さない。読み上げソフトがフォーカスした文を読むので、渡すと2回読まれる。拾ったかは `usePickUpDroppedFocus` が ref で返し、`useAnnouncement` の3つ目の引数（`readByFocus`）に渡す。拾うのは layout effect なので、読み上げの effect より先に済む。文は `key={children}` で作り直す。文がフォーカスを持っていれば、作り直しで落ちたフォーカスを新しい文が拾う（フォーカスのある要素の書き換えは読まれないため）。持っていなければ、新しい文を領域に渡す。見出しと本文の `MessageScreen`（満員、部屋が見つからない、接続が閉じた）は読み上げを持たない。閉じた画面の文は接続のお知らせが assertive で渡すので、部品でも言うと2回読まれる
- ホストの受付中の「全員が回答しました」は、見える説明の文と同じものを `HostControls` が polite で読む。`HostControls` は段階ごとに作り直されるので、次の問題へは持ち越さない
- 回答の時間と「締切になりました」を読み上げるのは `Answering` だけ。文は `AnswerFooter.tsx` の `answerAnnouncementOf` が、見える知らせと同じ中身で作る。締切のあとの分かれ道は `AnswerFooter` を作り直すので、そこで読み上げると2回読まれる
- toast は Base UI の Viewport が持つ `role="region"`・`aria-live="polite"` の領域（名前は「通知」）が読む。`notify` は `announce` を呼ばない。呼ぶと2回読まれる（`notify.test.ts` と `QuestionSetList.test.tsx` が確かめる）。toast を `aria-hidden` にして `announce` で読ませる形はとらない。toast 本体はフォーカスできる `role="dialog"` なので、隠すとフォーカスできる要素を読み上げから隠すことになり、キーボードで止める手段もなくなる
- テストは `liveRegion(politeness)`（`test/live-region.ts`）で領域を探し、`setup.ts` がテストのたびに `clearAnnouncements()` を呼ぶ。toast の Viewport も `aria-live="polite"` を持つので、`liveRegion` と e2e は `role` のない領域（`[aria-live="polite"]:not([role])`）だけを Announcer とみなす
- Playwright の `getByText` は部分一致なので、領域にも入っている見える文は、`{ exact: true }` か `getByRole('paragraph')` で探す

## 使い方のページ

- `/guide`（`src/routes/guide.tsx` と `src/features/guide/`）は、ホストと回答者の流れを、画面の画像と一緒に順に見せる（#285）。ログインせずに開け、API を読まない。入口（`/`、`src/features/landing/`）からは「使い方を見る」でつなぐ。ホストの最初の手順（ログイン）の画像は、入口のページを撮る
- 手順は `guide-steps.ts` の配列（見出し・説明・画像の名前・alt・`device`）だけに書く。DOM にも Vite にも頼らない値だけにし、撮影のスクリプトと node のテストからも読む
- 画像は `images/<名前>.png` に置き、`GuidePage.tsx` の `import.meta.glob`（`eager`・`?url`）で URL にする。`assetsInlineLimit: 0` なので同じオリジンのハッシュ付きの URL になり、CSP の `default-src 'self'` を通る。`csp.spec.ts` が、全部の画像が `/assets/` から読めることを確かめる
- `new URL(`` `./images/${name}.png` ``, import.meta.url)` の形は使わない。Vite はこれも glob に変えるが、ソースに glob の呼び出しの文字がないので、vitest 5 の `fsModuleCache` が前の一覧を残し、画像を足しても `src` が `undefined` になる（[Storybook](#storybook) の `story-files.ts` と同じ。vitest 5.0.5 で確かめた、2026-11-12）
- `<img>` の `width`・`height` は、`device`（`pc` 1280×800・`projector` 1920×1080・`phone` 390×844）の大きさで書き、読み込む前から場所を取る。スマホの画像は幅を絞る。`test/guide-images.test.ts` が、手順ごとに PNG があること、alt が空でないこと、PNG の大きさが `device` と同じこと、どの手順も使わない PNG がないことを確かめる
- 画像は撮影のスクリプトで撮り直す。画面を変えたら、同じ変更で撮り直す（[testing.md の「使い方の画像を撮り直す」](testing.md#使い方の画像を撮り直す)）
- 事前描画（SSG）はしない。全ページを noindex にする（#284）ので検索の利点がなく、重いのは画像のほうで、JS より先に文字が出る差は小さい。ADR 0006 の SPA の前提も変えることになる（2026-11-12 に決めた）

## レイアウトの落とし穴

どれも、スマホの幅（390px）で画面がはみ出すか、欄が隠れる原因になる。

- **縦に並べる `grid` には、`grid-cols-1` を付ける。** 付けないと、入力欄が本来の幅より縮まない
- **`w-full` の文を入れる flex の箱には、`min-w-0` を付ける。** 付けないと、文の1行の長さまで箱が広がる
- **下に固定した帯の高さは、決め打ちしない。** 中身で変わるので、`useHeightVariable` で測り、その分だけページの下を空ける

## テストの道具

- `test/fake-room-server.ts`: `FakeRoomServer.createSocket` を `connectRoom` の `createSocket` に渡す。テストはサーバーを台本で動かす。`open()`、`emit(message)`（`encodeServerMessage` を通す）、`emitRaw(string)`、`closeFromServer(code)`。クライアントのメッセージは `clientMessageSchema` で読んで `received` に入れるので、形の悪いものを送るとテストが落ちる。`tsconfig.app.json` の `include` に入れている
- `createAppRouter({ createRoomSocket })` が、接続を作る関数をルーターのコンテキストに置く。ルートのテストは、そこに `FakeRoomServer.createSocket` を渡す
- `test/fake-api.ts`: `stubFakeApi({ hostName, questionSets, questionSetDetails })` が全体の `fetch` を差し替え、`/api/auth/*`（Better Auth の本物のクライアントがそこを通る）と `/api/question-sets` に答える。`questionSets` は一覧の行だけ（開くと 404）。`questionSetDetails` は `GET` で読み、`PUT` で置き換えられる。`POST` と `PUT` は本文を `questionSetSchema` で確かめ、本物の API と同じく 400 を返す。`requestsTo(method, path)` で送ったものを読み、`expireSession()` でそのあとの呼び出しを 401 にする。`goOffline()` は `fetch` を、送らずに（`received` にも残さず）`TypeError` で落とし、ブラウザと同じく `window` に `offline` を送る。TanStack Query の `onlineManager` はこれを聞いて切り替わる。`goOnline()` で戻す。`setup.ts` はテストのたびに `onlineManager.setOnline(true)` で戻す（`onlineManager` はモジュールに1つ）。`hold(method, path)` は、その経路の応答を、返す `release()` を呼ぶまで止める（受け取りの記録と状態の書き換えは先に済ませる）。押したあとの処理中の画面と、二度押しで送る回数を確かめるときに使う
- 処理中のボタンのフォーカスは、`toHaveFocus()` だけでは確かめられない。jsdom は、フォーカスのある要素が `disabled` になってもフォーカスを外さない（ブラウザは外す）。`toHaveAttribute('aria-disabled', 'true')` も一緒に確かめ、`disabled` 属性でないことを見る。同じ理由で、`toBeEnabled()`/`toBeDisabled()` は `disabled` 属性しか見ないので、`pending` のボタンには使わない
- 処理中の二度押しは、`expect(fireEvent.click(button)).toBe(false)` で確かめる（既定の動きが取り消されると `false`）。ブラウザはボタンの上の Enter と Space をクリックに変えるが、jsdom はキーからクリックを作らないので、`fireEvent.keyDown` では何も確かめられない。送った件数は、`hold` の `release()` のあと、結果が出てから読む。偽の API は要求の本文を読んでから記録するので、押した直後に読むと2本目を数え損ね、二重送信を見逃す（PR #405）
- `setup.ts` はテストのたびに `vi.unstubAllGlobals()` を呼ぶ。セッションを読むルート（`/admin`、`/login`）のテストは、先に `stubFakeApi` を呼ぶ
- 偽のタイマー: `vi.useFakeTimers()` は `requestAnimationFrame` と `performance.now()` も偽にする。小さな `act` の歩みで進める（`QuestionView.test.tsx` の `advance`）。次のタイマーは描き直したあとの effect で掛かるので、1回の長い `act` では最初の1回で連鎖が止まる

## 画面を実際に確かめる

画面を変えてテストが通ったら、Playwright MCP で本物のアプリでも確かめる。回答者の画面は、スマートフォンの幅（390×844）で見る。

- いちばん簡単なホストのログインは、E2E のビルドを使う方法。次を動かし（ポート 4173、`.wrangler/e2e` を消す）、`fetch('/api/e2e/login', { method: 'POST' })` が返した一覧を `page.context().addCookies(cookies)` に渡す。HMR はないので、変えたら動かし直す

  ```sh
  pnpm --filter @zubatto-quiz/web run e2e:serve
  ```

- `vite dev` では、GitHub を使わずにホストになる。手元の D1 に `user`、`session`、問題セットを入れ（`apps/api` から `wrangler d1 execute DB --local --persist-to ../web/.wrangler/state`）、cookie の `better-auth.session_token` = `encodeURIComponent(token + '.' + base64(HMAC-SHA256(BETTER_AUTH_SECRET, token)))` を `browser_run_code_unsafe`（`page.context().addCookies`）で足す。秘密の値はスクリプトの中で `apps/api/.dev.vars` から読み、表に出さない
- `POST /api/rooms` で部屋を作る（入れた問題セットの `id` は UUID にする。そうしないと 400 になる）。1つのタブで `page.evaluate` を使ってホストの WebSocket を開いてそこから進行の操作を送り、2つ目のタブで遊ぶ。終わったら、入れた行を消す
- スクリーンショットは `.playwright-mcp/`（gitignore してある）の下にしか保存できない
- QR が読めるかを確かめるには、要素のスクリーンショットを base64 で `page.evaluate` に渡し、Chromium の `BarcodeDetector` で読む。`fetch('data:…')` は CSP の `connect-src` に止められるので、`atob` でバイト列に戻して `Blob` にし、`createImageBitmap` に渡す
- 回答者を何人も入れるには、`tools/loadtest` の `Bot.join(url, origin, name, mode)` を使う。Node の WebSocket は `Origin` を付けられる。ブラウザのタブを人数分開くより軽い
