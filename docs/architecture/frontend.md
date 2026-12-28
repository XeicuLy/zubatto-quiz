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

ホストは GitHub でログインする。パスワードは持たない。

```mermaid
sequenceDiagram
  participant H as ホストの画面
  participant A as API
  participant G as GitHub
  H->>A: 「GitHub でログイン」を押す
  A-->>H: GitHub の URL
  H->>G: 移る
  G-->>A: 本人だと確かめて戻す
  alt 許可リストにいる
    A-->>H: 問題セットの一覧へ
  else いない
    A-->>H: ログイン画面へ戻し、理由を出す
  end
```

ログインの道具（Better Auth）に触るのは `src/api/auth-client.ts` だけにする。API を Go で作り直すときに、このファイルだけを直せば済む。

- **管理画面は、移るたびにログインを確かめ直す**（`requireHost`）。前に読んだ値を信じると、別のタブでログアウトしたあとも、画面の中を移れてしまう
- **画面の確かめは、見せないためだけのもの。** データを守っているのは、[API の側の確かめ](backend.md#ホストの認証)
- **ログアウトしたら、読んだデータを全部捨てる。** 残すと、次に使う人に前のホストの一覧が見える

## ホストの管理

`/admin/hosts` は、管理者がホストを足し、外す画面。GitHub のユーザー名で足す。管理者でない人が開くと、問題セットの一覧へ移る（`requireAdmin`）。

失敗は、直す場所に出す。

| 失敗                                                          | 出す場所     |
| ------------------------------------------------------------- | ------------ |
| 名前を直せば通る（形の誤り、GitHub にいない、もう足してある） | 入力欄の下   |
| もう一度押せば通るかもしれない（通信の失敗など）              | ボタンのそば |

- **操作のあとに一覧を読み直すのは、サーバーの一覧が画面とずれたと分かったときだけ。** ログインが切れたときに読み直すと、一覧の場所にも同じ誤りが出て、行のそばの誤りが消える。問題セットの一覧も同じ。タブに戻ったときの読み直しは、いつも行う
- **行を消したとき、フォーカスがその行にあれば、画面の見出しへ移す。** 押したボタンが、行ごと消えるため

外すと何が消えるかは、[backend.md](backend.md#ホストの認証) にある。

## 問題セットの編集

書いている内容（下書き）は画面の中だけで持ち、保存を押したときに丸ごと送る。

```mermaid
flowchart TB
  D["下書きを直す"] --> S["保存を押す"]
  S --> V{"直すところがある？"}
  V -->|はい| F["最初の誤りの欄へ<br/>フォーカスを移す"]
  F --> D
  V -->|いいえ| P["丸ごと送る"]
  P -->|成功| N["保存できたと知らせる"]
  P -->|失敗| E["保存の帯に理由を出す<br/>（下書きは残る）"]
```

| 役割                           | ファイル                   |
| ------------------------------ | -------------------------- |
| 下書きの直し方、誤りの見つけ方 | `question-set-draft.ts`    |
| 保存と、離れる前の確かめ       | `use-question-set-save.ts` |
| 画面                           | `QuestionSetEditor.tsx`    |

- **新しい問題セットは、最初に保存するまでサーバーに作らない。** 作らずに離れても、一覧に空のセットが残らない
- **誤りの決まりは、画面に書かない。** API と同じ protocol のスキーマで確かめ、画面は日本語の文を当てるだけ
- **編集は、1つの関数（`editorReducer`）を通す。** 足す・消す・並べ替えのあとは、続けて触る場所へフォーカスを移す（`focusAfter`）
- **開くたびに読み直す。** 前に読んだ内容から書き始めると、別のタブで保存した分を消してしまう
- **保存していない変更があれば、離れる前に確かめる。**
- **別の画面へ移っているあいだは、打てなくする。** そこで打った分は、確かめも出ずに消えてしまうため

## 読み上げ

画面の変化は、目で見えない人にも声で伝える。ブラウザは、「読み上げ領域」（live region）と印を付けた箱の文字が変わると、読み上げソフトに伝える。

```mermaid
flowchart TB
  C["画面の状態が変わる"] --> Q{"フォーカスが<br/>その文へ移った？"}
  Q -->|はい| R["読み上げソフトが<br/>その文を読む"]
  Q -->|いいえ| A["useAnnouncement で<br/>読み上げ領域に文を入れる"]
  A --> R
```

領域は `Announcer` が、ふつう用と急ぎ用の2つをいつも置いておく。画面は `useAnnouncement` で文を渡す。文が変わるか、渡した部品が消えると、前の文は取り下げる。

この図を通らないものもある。成功の知らせ（toast）は toast の領域が、失敗の文は `role="alert"` の箱が、自分で読ませる。

- **画面と一緒に現れる文には、`role="status"` を付けない。** 箱と文が同時に出ると、読まれないことがある
- **同じことを2回読ませない。** フォーカスで読まれる文、toast や `role="alert"` の文は、`useAnnouncement` に渡さない
- **`useAnnouncement` に渡す文は、急ぐものだけ、読んでいる途中に割り込ませる**（`assertive`）。接続が閉じたときと、部屋が終わったとき。ほかは順番を待たせる（`polite`）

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
