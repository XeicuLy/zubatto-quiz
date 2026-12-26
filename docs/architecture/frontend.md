# 画面の仕組み

`apps/web`（SPA と、`/api/*` を転送する画面の Worker）が、どう動き、どこに何があるかをまとめる。決めた理由の大もとは [ADR 0006](../adr/0006-spa-and-api-worker-layout.md) と [ADR 0007](../adr/0007-ui-components-approach.md) にあり、ここには ADR に書いていない約束と、コードのどこで守っているかを書く。

コードを書くときに守る約束は、[CLAUDE.md](../../CLAUDE.md) に1行ずつ残している。この文書はその説明で、見出しを変えるときは CLAUDE.md のリンクも直す（docs-check が確かめる）。要件の ID（`S1` など）は[要件定義書](../requirements/zubatto-quiz.md)で引く。部屋の DO やメッセージの側の話は [backend.md](backend.md) にある。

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
- `index.html` に書いたコメント（`<!-- -->`）は、`vite build` で消える（#448）。Vite は JS と CSS を minify するが HTML はしないので、そのままだと設計のメモがブラウザの Elements に出る。`strip-html-comments.ts` のプラグインが、Vite が `<script>` と `<link>` を差し込んだあとの HTML（`transformIndexHtml` の `order: 'post'`）から、コメントだけの行を行ごと消す。元の `index.html` のコメントは残し、`vite dev` では消さない（`apply: 'build'`）。`test/strip-html-comments.test.ts` が関数を、E2E の `csp.spec.ts` が `/` の応答の本文を確かめる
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

- 色の役割は shadcn の名前（`background`/`foreground`、`card`、`primary`/`primary-foreground`、`muted`、`destructive`/`destructive-foreground`、`border`、`input`、`ring`…）にそろえる（#124、ADR 0007）。どれも `@theme inline` の項目で、中身は `:root`（明るい管理画面）と `.stage`（暗いステージ）に置いた素の変数。そのため `bg-primary` は `var(--primary)` をそのまま読み、`.stage` の中では値が入れ替わる。`@custom-variant dark` も `.stage` を指す。`.stage` は画面の route の外枠に付ける。ホストの画面（`routes/rooms/$roomId/host.tsx`、`host.test.tsx` が確かめる）と回答者の画面（`routes/r/$roomId.tsx`）に付いている
- アプリだけの色は `<name>` と `<name>-foreground` の組にする（`choice-1`…`4`、`spotlight`、`correct`、`alert`）。`alert` はステージのお知らせの帯で、エラーと危ない操作には `destructive` を使う
- 前の名前（`stage*`、`backstage*`、`on-*`、`alert-strong`）は #134 で消した。Tailwind は知らない class を黙って捨てるので、画面に書き戻しても色が抜けるだけで、型もほかのテストも落ちない。`test/color-roles.test.ts` が、src の画面のファイルにその名前があると落ちる。暗い面の印の `.stage` と、投影の大きさの `text-stage-*`・`p-stage` は残る名前で、数えない
- 暗い面の一段明るい紺は、`card`・`secondary`・`muted`・`accent` が今は同じ値。値でなく役割で選ぶ。囲み（参加用 URL の箱、あなたの位置、ランキングの行）は `card`、名前のチップは `secondary`、押せなくなった選択肢や時間のバーの溝は `muted` と `muted-foreground`
- 色を反転させて目立たせるもの（ランキングの自分の行、QR の白い板、時間のバー）は `bg-primary text-primary-foreground`、その中の「あなた」は `bg-primary-foreground text-primary`。選択肢のパネルの上の番号の丸の影は `bg-background/25`（パネルは暗い面にしか出ない）
- 文字と背景の組は、投影でもスマホでも 4.5:1 以上にする（ADR 0007）。`test/contrast.test.ts` が、組の表（`<name>-foreground` と `<name>`、面ごとの `foreground` と `background` など）のコントラストを、コンパイルした CSS の値から計算する。計算は oklch → OKLab → 線形 sRGB → 相対輝度で、依存は増やさない。sRGB の外の色は、sRGB の画面では切り詰められ、P3 の画面ではそのまま出て明るさが変わるので、2通りに測って低いほうを見る。新しい組を作ったら表に足す。回答の分布の外れの行は、選択肢の色の棒（`choiceColors` の `bar`）を半透明で重ねた上に `muted-foreground` の文字を書くので、`bar` の不透明度を読み、sRGB の値どうしで重ねた色と比べる。明るい黄色（4番）だけ、35% では 3.15:1 になるので 20% にしている。実際の画面は、E2E の axe の `color-contrast` でも確かめる（[testing.md](testing.md#アクセシビリティの自動チェック)）。どのトークンをどこで使うかの一覧は [docs/design/README.md](../design/README.md#トークンの一覧と使い分け) にある
- 選択肢の白い文字が 4.5:1 に届くよう、`choice-1`〜`3` は文字ではなく背景を暗くした（#126）。番号がいつも出ているので、4色の見分けは番号でもできる。どれも sRGB の中に収まる値にしてある

## 文字と余白とフォーカス

値は、デジタル庁デザインシステムを 2026-10-30 に確かめたもの（#125、ADR 0007）。

- 字体は2つ。飾り文字の Dela Gothic One は、投影の数字・順位の `font-numeral` とロゴの `font-logo` だけに使う。ほかは本文の M PLUS 1 で、見出しは `font-bold` で太くする。入力欄は親の字体を受け継ぐので、ラベルに飾り文字を付けると入力と字体がずれる。`font-numeral` は数字だけを包み、「第」「問」「秒」「位」「点」「人」などの単位と記号は外の `font-bold`（M PLUS 1）で出す。`shared/results/` の部品は、variant の対応表で投影のときだけ `font-numeral` を渡す。`test/font-roles.test.ts` が、使ってよいファイルを確かめる
- Dela Gothic One は太さ 400 しかなく、`font-bold` の中ではブラウザが字を太らせて潰す。`@layer base` の `html { font-synthesis-weight: none }` がこれを止める。M PLUS 1 は可変フォントで本物の太さを持つので、影響しない
- 文字の大きさは役割で選ぶ。`text-verdict`/`display`/`title`/`lead`/`heading`/`body`/`note`/`label`（どれも大きさ・行の高さ・字間をまとめて決める）を使い、`text-lg` は使わない。行の高さはトークンが決めるので、`leading-*` を重ねない。どの役割をどこで使うかは [docs/design/README.md](../design/README.md#文字) の表にある。`test/text-roles.test.ts` が、画面のファイル（テストとストーリーを除く）に `text-xs`〜`text-9xl` がないことを確かめる。正規表現は class の切れ目で区切るので、`text-stage-label` などの役割の名前には当たらず、`md:text-xl` や `text-xl/7` には当たる。コメントの中の文字にも当たるので、コメントでも大きさの名前は書かない。vw の `text-stage-*`/`p-stage` のトークンは、プロジェクターに映す画面だけで使う
- 足した3つの段は、`text-2xl` より大きかった場所から決めた（#272）。`text-verdict`（64px）は ① の正誤だけ、`text-display`（48px）は1行の大きな数とロゴ、`text-lead`（24px）は回答者画面の問題文と文の中の数。`text-display` は1行で出すので、手本の 140% では上下が空きすぎ、120% にした
- 余白は、ものどうしの関係で名前を付ける。`related`/`item`/`cluster`/`section`（8/16/24/64 px）。`--spacing-md` のような大きさの名前は足さない。足すと `max-w-md` がそれを読んでしまう
- `@layer base` の `:focus-visible` が、`--ring` の 4 px の outline を 2 px 離して描き、その間を `--color-focus`（Yellow-300）の `ring-2` で埋める。この ring は Tailwind の影の変数を通るので、`shadow-panel` と重ねられる
- スクリプトだけでフォーカスを当てる要素（ホストの操作のあとの、映している見出し）には `focus-target` を使う。`outline-none` では黄色の ring が残るため
- 画面や帯ごと入れ替わると、押したボタンが消えてフォーカスが `body` へ落ちる。行き先が決まらない入れ替わりでは、新しく出た要素が `usePickUpDroppedFocus(ref)`（`components/a11y/focus.ts`）で拾う。出たときにフォーカスが `body` にあるときだけ移し、ほかの所にあるフォーカスは奪わない。いま使うのは、接続が閉じたときなどの `MessageScreen` の見出しと、`HostEndedBar` の「この部屋は終わりました」（#331）、つなぎの `StatusScreen` の文、回答者の待機（`WaitingRoom`）とホストの待機（`HostLobby`）の見出し（#334）。拾う要素には `tabIndex={-1}` と `focus-target` を付ける。押した操作の行き先が決まっているとき（ホストの進行の `settleFocus`、消した行の `onRemoved`、編集の操作の `focusAfter`）は、これを使わない。拾ったかを返すので、拾った文を読み上げ領域にも渡して2回読ませないために使える（[読み上げ](#読み上げ)）
- 経路を移ったあとも同じで、押したリンクやボタンは前の画面ごと消える。`createAppRouter`（`router.tsx`）が `router.subscribe('onRendered', …)` で、移り終えたら `pickUpDroppedFocusAfterNavigation`（`focus.ts`）を呼び、フォーカスが `body` にあるときだけ `main h1` へ移す（#334）。`onRendered` は新しい画面の commit のあとに来るので、移った先が自分で移したフォーカス（編集の画面の `focusSave`、`usePickUpDroppedFocus`）は先に済んでいて、奪わない。残った上の帯のリンクで移ったときも、リンクに残す。開いたばかり（`fromLocation` がない）と、パスが変わらないとき（検索の値だけ）は動かさない。経路で移れる画面の `h1`（一覧、編集、ホストの管理、入口、使い方、ログイン、参加の入力、見つからない・エラーの画面、`titleAs="h1"` の `LoadErrorCard`）には `tabIndex={-1}` と `focus-target` を付ける。`h1` がない画面（ホストの「部屋につないでいます…」）は、`StatusScreen` が自分で拾う
- 要素ごとの `focus-visible:outline-*` のクラスは、これを上書きしてしまう。`components/ui` の部品は持たないので、部品に置き換えると消える。まだ部品になっていないところ（下線のリンク、回答者の早押しのパネルなど）は、置き換えるまで残る

## shadcn と cn

- `shadcn init`（CLI 4.22.1、`base-nova`）は1回だけ動かした。見た目を変えるものは取り除いた。Geist と `--font-sans` の上書き、`--radius-*`、`tw-animate-css`、`*` への `@layer base` のルール（`border-border outline-ring/50` はブラウザの既定のフォーカスリングの色を変えてしまう）、`body` と `html` のルール、チャートとサイドバーの色。`lucide-react` も外した。`@base-ui/react` と `class-variance-authority` は、`components/ui` の部品が使う（[UI の部品](#ui-の部品)）。Geist、radius の上書き、役割の色を全体に当てるルールが戻ると、テストが落ちる
- `shadcn` を devDependency に入れているのは、`@import 'shadcn/tailwind.css'`（`data-open:` のようなバリアント）のためだけ。その中の8つの `@property` のルールと、`.shimmer` の動きを減らすルールはいつも出力に入り、残りは使ったときだけ入る
- `cn` は `src/lib/tailwind.ts` にある（`cn/config` の `createCn`。`components.json` の `utils` の別名もここを指す）。色とフォントでない `@theme` の名前は、すべて `createCn` に教える。教えないと、`cn('text-stage-label', 'text-foreground')` が文字の大きさを落としてしまう。`test/cn-theme.test.ts` が styles.css から名前を読むので、新しい `@theme` の名前は、`tailwind.ts` に並べるまでテストが落ちる
- oxfmt が Tailwind の class を並べ替えるのは、`className` の文字と、`cn`・`cva` の引数の文字（`.oxfmtrc.json` の `sortTailwindcss.functions`）だけ。定数に入れた文字は並べ替えないので、部品の class は定数にまとめず、呼び出しの中に書く（`Input` と `Textarea` は同じ枠の class を別々に持つ）。並べ替えの基準は `apps/web/src/styles.css` なので、前の名前のまま残すデザインのモック（`docs/design/mock/*.html`）は、`ignorePatterns` で整形から外している
- 試しに作ったプロジェクトでは、`init` が書いた `button.tsx` が `cn` を `cn` から直接 import していた。そういう import は `@/lib/tailwind` に向け直す
- `@source not` で `test/` と `*.test.*` を Tailwind の読み取りから外している。こうすると、テストの表に書いたクラス名が出力に入らない（`animate-spotlight-in` は、`styles.test.ts` に名前があったせいで出力に入っていた）
- vitest は、CSS の import をすべて（`?raw` も）`''` に変える。styles.css は、`test/` の node のテストで `node:fs` を使って読む

## UI の部品

画面で使うボタンなどの部品は `src/components/ui/` に置く。shadcn/ui の Base UI 版のひな形をもとにし、このアプリの決まりに合わせて書き換えた（ADR 0007）。

- 画面は `components/ui` の部品だけを使い、`@base-ui/*` を直接 import しない。`.oxlintrc.json` の `no-restricted-imports` が `apps/web/src/components/ui/` の外からの import を止める。土台を替えるときは、`components/ui` の中だけを直せばよい
- ひな形は `pnpm exec shadcn add <名前> --view`（`apps/web` で、CLI 4.22.1）で見て、手で書き写す。`add` をそのまま動かすと、依存を足し直したり、`cn` を `cn` から import したりする
- ひな形から外すもの: フォーカスの class（`outline-none`、`focus-visible:ring-3 ring-ring/50` など）。`styles.css` の `:focus-visible` が面ごとの二重の枠を出すので、部品が上書きすると崩れる。`transition-all` も外す。動きは最速正解者と優勝の発表の1か所だけにする決まりのため。`button.test.tsx` が、どの variant と size にもフォーカスの class がないことを確かめる
- 色は役割の名前（`bg-primary` など）だけで選び、面（明るい・暗い）は variant にしない。`.stage` の中では同じ名前の値が入れ替わるので、同じ部品が両方の面で使える

`Button`（`button.tsx`）:

- `variant` は shadcn の名前にそろえ、使うものだけを残した。`default`（画面でいちばん押してほしい操作）、`outline`（それと並ぶ別の操作）、`destructive`（消すなど戻せない操作）、`link`（目立たせない操作。危ない操作には `className="text-destructive"` を足す）
- `size` は `sm`（一覧の行の中など、いくつも並ぶ場所）、`default`、`lg`（画面に1つの大きな操作）。高さを決め、文字は1行の `text-label`（`sm` は `text-note`）にする
- `stage` の size は、プロジェクターに映す画面（ホストの待機画面の「URL をコピー」）だけで使う。文字は vw で伸びる `text-stage-label` で、高さと余白は `default` の比を em で写した `h-[2.75em] px-[1.25em]`。rem で決めると、投影では文字だけが大きくなって詰まる
- `link` の `sm` は左右に余白（`px-4`）を持つ。並べるときは `gap` を足さず、その余白で間をとり、並びの箱に `-mx-4` を付けて文字の端を見出しや帯の余白にそろえる（ホストの操作バーのやり直し・終了・音、問題の上へ・下へ・消す）
- 置く場所で見た目を変える部品（`SoundToggle`）は、`Button` の `variant`・`size`・`className` をそのまま受け取って渡す
- 角はすべて `rounded-full`。早押しパネルの厚み（`shadow-panel` と、押すと沈む `active:translate-y-1.5`）は、cva の `compoundVariants` で `default` × `lg` だけに付ける。目立たせるのは、その画面の大きな主の操作1つにする
- `outline` の枠は `border-foreground`。文字でない枠も、隣の色に 3:1 以上にする（ADR 0007 のデジタル庁デザインシステムの値）。`border` の色では、どちらの面でも届かない
- `type` は Base UI が既定で `"button"` を付ける。フォームを送るボタンだけ `type="submit"` を渡す
- 押した操作を送っているあいだは、`disabled` ではなく `pending` を渡す（#331）。`disabled` 属性にすると、押したボタンからフォーカスが `body` へ落ち、送り終えても戻らない。スクリーンリーダーでは居場所が分からなくなり、キーボードでは次の Tab の行き先が読めない。`pending` は Base UI の `focusableWhenDisabled` で `aria-disabled="true"` にし、フォーカスをボタンに残す。押しても `onClick` を呼ばず、`type="submit"` でもフォームを送らない（Base UI がクリックの既定の動きを止める。入力欄の Enter で送る暗黙の送信も、送るボタンのクリックなので同じく止まる）。そのため、二度押ししても送るのは1回だけ。見た目は `disabled` と同じく薄くし（`aria-disabled:opacity-50`。Tailwind の `disabled:` は `:disabled` を見るので効かない）、押した見た目も出さない。画面は `focusableWhenDisabled` を直接渡せない（`ButtonProps` から外した。ADR 0007 の DD4）
- いま `pending` を使うのは、問題セットの編集の「保存する」「保存して一覧へ」、一覧の「部屋を作る」、ホストの追加、GitHub でログイン、`ConfirmDialog` の2つのボタン。管理画面のログアウトは文字のリンクに見せるので `Button` を使わず、同じ形（`aria-disabled` と、押されても `signingOut` なら何もしない）を手で書いている。押せない理由が処理中ではないボタン（締切のあとの「この問題をやり直す」、先頭の問題の「上へ」など）は `disabled` のまま
- アイコンは文字と並べて子に置く。`svg` は文字の 1.25 倍の大きさになり（`size-*` を付けたものはそのまま）、文字との間は `gap-related` でとる。アイコンは `aria-hidden` にし、ボタンの名前は文字だけにする
- ブランドのロゴは `src/components/icons/` に、ライセンスのはっきりした配布元の SVG の path をそのまま JSX で置く。`lucide-react` は 1.0 でブランドのロゴを消した（2026-10-31 に確かめた）。GitHub のロゴ（`github-mark.tsx`）は Simple Icons の `github.svg`（CC0-1.0）で、著作権表示が要らない。MIT のもの（Primer Octicons など）を写すときは、著作権表示と許諾文もファイルに入れる。`fill="currentColor"` で文字の色に合わせる。simpleicons.org などから実行時に読み込むと CSP で止まるので、path を写す。インラインの SVG は `<style>` でも `style` 属性でもないので、CSP は変えなくてよい
- `<Link>` をボタンの見た目にするときは、`className={buttonVariants({ ... })}` で class だけを渡す。`Button` の `render` で `<a>` を描かせると `role="button"` が付き、リンクとして読まれなくなる

`Field`・`Input`・`Textarea`（`field.tsx`）:

- `Field` は `label`・`hint`・`error` を受け取り、`useId` で作った id で、ラベル・入力欄・ヒント・誤りをつなぐ。画面は `id` も `aria-invalid` も `aria-describedby` も書かない。つなぎは context で渡し、`Field` の中の `Input` と `Textarea` が受け取る。`<div>` で包んでも届くので、単位（「秒」）と横に並べてよい。どちらもつなぎを props のあとに広げるので、画面から `id` を渡してもラベルとのつなぎは崩れない
- 誤り（`error`）があれば `aria-invalid` にし、ヒントのかわりに誤りを `role="alert"` で出して `aria-describedby` で指す。なければヒントを指す。`error` は文字だけを受け取り、文字として描く（入れた名前が入ることがある。ADR 0004）
- shadcn/ui の `field` のひな形は、組み合わせる部品を並べるだけで id をつながないので、写していない。Base UI の `Field` も使わない。外から決めた誤りを出すには `Field.Error` に `match` を渡す必要があり、検証と出し入れの状態も持ち込むため。このアプリは protocol のスキーマで確かめて、誤りの文字を渡すだけ
- `Input` と `Textarea` は `Field` の外でも、ふつうの `<input>`・`<textarea>` として使える（ラベルを見せず `aria-label` で名付ける欄。問題の編集画面の選択肢）。そのときは id も aria-* も付けないので、誤りをつなぐなら画面が `aria-invalid` と `aria-describedby` を書く
- `Textarea` は `Input` と同じ枠と色で、shadcn のひな形の `field-sizing-content` を残し、打った行の分だけ高くなる（効かないブラウザでは `rows` の高さ）
- 入力欄の枠は `border-muted-foreground`、誤りのときは `aria-invalid:border-destructive`。`border-input` は、どちらの面でも背景に 3:1 に届かない（明るい面で 1.35:1、暗い面で 1.64:1）。`test/contrast.test.ts` が、枠と隣の色の 3:1（WCAG 2.2 の 1.4.11）を確かめる
- 色は役割の名前で選ぶので、暗い面に置くときは、外側に `.stage` が要る。回答者の画面は `routes/r/$roomId.tsx` の外枠が付ける

`Card`（`card.tsx`）:

- ひとまとまりの知らせや内容を囲む面。`rounded-panel border-2 bg-card p-5 text-card-foreground` で、枠の色を `variant` で選ぶ。`default`（`border-border`）と `destructive`（誤りの知らせ。`border-destructive`）
- shadcn/ui の `card` のひな形から、`Card` 本体だけを写した。`CardHeader`・`CardTitle` などは写していない。中身の見出しは画面ごとに要素（`<p>`・`<h1>`）も大きさも違うので、画面が書く
- `role` は画面が渡す。誤りの知らせなら `role="alert"`。外側の余白（`mt-8` など）も `className` で渡す
- 置き換えたのは、class がそろっていた誤りの知らせ（ログイン画面と、問題セットの一覧と編集画面の読み込みの失敗。後者はいま `LoadErrorCard` の中にある）だけ。一覧の `<ul>`（1px の枠と `divide-y` で行を区切る）、空のときの点線の枠、問題の編集のカード（誤りで枠の太さが変わる）は形が違うので、まだ `Card` にしていない

`ConfirmDialog`・`useConfirm`（`confirm-dialog.tsx`）:

- 戻せない操作の前の確かめ。ホストのやり直しと終了、問題セットを消す、保存せずに編集画面を離れる、の3つがこれを使う（#133）
- shadcn/ui の `AlertDialog` は使わない。モーダルで画面を覆うので、ホストの確認のあいだ残り時間が見えなくなる（ADR 0007）。開いたボタンや帯の場所に、その場で出す。`window.confirm` も、残り時間と接続を止めるので使わない
- 画面が渡すのは `title`（`alertdialog` の名前）・`detail`（説明）・`confirmLabel`・`onConfirm`・`onCancel`。やめる側の名前は `cancelLabel`（既定は「やめる」）、ボタンの大きさは `size`（置く場所に合わせて、ホストは `lg`、一覧の行は `sm`）で変える。確定はいつも `destructive`
- 開いたら、やめる側のボタンにフォーカスを当てる（ref を使い、`autoFocus` は使わない）。Esc で `onCancel` を呼ぶ（`alertdialog` の `onKeyDown` が、中のボタンから上がってくるものを受ける）
- `pending`（一覧で消しているあいだ、ホストを外しているあいだ）は、両方のボタンを `Button` の `pending` にし、Esc も受けない。押した「本当に消す」にフォーカスが残るので、失敗したときもそこが居場所になる
- 閉じたときのフォーカスの戻し方は2つある。開いたボタンと置き換えて出すとき（ホストの帯、一覧の行）は、`useConfirm` を使う。`open(which, ref)` で開いたボタンの ref を覚え、閉じて描き直したあとに、その ref が指す新しいボタンへ戻す。開いたボタンが残るとき（編集画面の「問題セットの一覧に戻る」）は、`ConfirmDialog` が開く前の `document.activeElement` を覚えていて、閉じたときにまだ画面にあれば戻す。置き換えるときは、開いたボタンがクリックと同じ描画で外されるので、覚えた要素は `body` になり、2つがぶつかることはない
- `useConfirm` は、作り直した直後には何も開いていないので、作っただけではフォーカスを動かさない。ホストの帯は段階ごとに key で作り直し、フォーカスは `HostPage` が見出しへ移す
- 確定で行ごと消える一覧（問題セットを消す、ホストを外す）では、どちらの戻し方も働かない。フォーカスのある「本当に消す」が行と一緒に消え、`body` へ落ちる。そこで行は `onRemoved` を受け取り、消せたとき（と 404）に、フォーカスが行の中にあれば一覧を読み直す前に呼ぶ。画面は h1 に `tabIndex={-1}` と `focus-target` を付け、そこへ移す。消しているあいだにほかの所へ移っていたら、奪わない

`Toaster`・`toastManager`（`toast.tsx`）と `notify`（`shared/feedback/notify.ts`）:

- 成功を知らせる toast（#287）。いま使うのは、一覧で問題セットを消したときの「「〇〇」を消しました」。失敗には使わない。失敗は消えずに、原因の近くに残す
- shadcn/ui の `sonner` は使わない。読み込み時に `document.createElement('style')` を `<head>` に差し込み、CSP（`style-src` がなく `default-src 'self'` が効く）に止められる。ADR 0007 の Radix の Dialog と同じ理由。Base UI 1.9.0 の `toast/` には `<style>` を作るコードがなく、位置などの値は React の `style` prop（CSSOM）で入るので止められない。`e2e/csp.spec.ts` が、問題セットを消して toast を出し、CSP の違反がないことと `<style>` 要素が0件のままであることを確かめる
- `shadcn add toast --view`（Base UI 版）を写し、次を外した。重ねて縮める動きと `transition`（動きは1か所だけの決まり。縦に並べ、上限の3つを超えた古いものは `data-limited:hidden` で隠す）、フォーカスの class、閉じるボタン・アクション・説明（成功の知らせは待てば消え、文は題1つで足りる）、アイコンの `lucide-react`（入れていない。印はインラインの SVG）
- 題（`Toast.Title`）は `render={<p />}` で `<p>` にする。Base UI は既定で `<h2>` を描き、toast が出るたびに画面の見出しの並びに知らせが混ざる。toast（`role="dialog"`）の名前には `aria-labelledby` で変わらずなる
- `Toast.Portal` は使わない。`<body>` の直下に描くと、Storybook の `.stage` の箱の外に出て暗い面の色が当たらない。Viewport は `fixed` なので、`__root` の末尾に置けば同じ場所に出る
- 位置は、スマホの幅では上に幅いっぱい（両端は余白）、`sm` 以上では右に寄せる。問題セットの編集とホストの進行は下に操作の帯を固定しているので、下に出すと、保存したあとフォーカスのある「保存する」や、作った直後に開いた部屋の「第1問を出す」を覆う（WCAG 2.4.11。#290 で下から移した）。上に出すときは、ヘッダーの下にずらす（`top-[calc(var(--header-height,0px)+…)]`）。右上のままだと、管理画面の「ログアウト」とリンクを6秒ほど覆っていた（#339）。高さは `AdminLayout` が `useHeightVariable` で測って html の `--header-height` に入れる。ヘッダーは固定でなく文書の頭にあるので、スクロールしても toast には重ならない。ヘッダーのない画面では変数がなく、上の端から余白だけ離す。払って閉じる向きも、出ている角の方（`swipeDirection={['up', 'right']}`）にする。一度に見せるのは1つだけ（`limit={1}`）。積み重なると、低い画面（横向きのスマホ）では下の操作の帯まで伸びてボタンのクリックを取るため。新しいものが出ると古いものは `data-limited` で隠れるが、読み上げは出たときに済んでいる。色は `bg-primary` と `text-primary-foreground` で、枠を持たないので、面そのものが下の画面の `background`・`card` に 3:1 以上になることを `test/contrast.test.ts` が確かめる
- `Toaster` は `__root` の `Announcer` の隣に置く。経路の外にあるので、保存して一覧へ移るときも toast は消えない
- 画面は `toastManager` を直接触らず、`notify(message)` を呼ぶ。`notify` は hook ではないので、mutation の `onSuccess` からそのまま呼べる。消えるまでの時間は `notifyTimeoutOf` が文の長さで決める（最低 6 秒、1文字 150 ms。WCAG 2.2.1）。hover とフォーカスのあいだは止まり、Esc で閉じる（どちらも Base UI が持つ）。読み上げは[読み上げ](#読み上げ)の節
- テストでは `setup.ts` が、テストのたびに `toastManager.close()` で全部閉じる。manager はモジュールに1つなので、消えるまでの timer を次のテストに残さない。ストーリーは、ストーリーごとに `createToastManager()` で manager を作って `Toaster` に渡し、`useEffect` から `timeout: 0` で1つ出す。Provider は `useEffect` で manager を購読し、子の effect は親より先に走るので取りこぼさない（`useLayoutEffect` だと購読の前に出して消える）

`ActionError`・`LoadErrorCard`・`describeApiError`（`shared/feedback/`）:

- 失敗の知らせ（#288）。toast にせず、次の操作か読み直しまで消えない `role="alert"` で、原因の近くに残す。入力の誤り（欄の下と保存の帯の要約）は `Field` と `errorSummaryOf` のままで、これらは使わない
- `describeApiError(error)` は投げられた値を `unauthorized`（401）・`notFound`（404）・`conflict`（409）・`limitReached`（409 `limit_reached`。持てる数の上限で、問題セットは消せば、部屋は終えれば作れる。所見 A6）・`offline`（fetch が届かなかったときの `TypeError`。オフライン、DNS、接続の切断）・`unavailable`（5xx）・`other`（400・403、応答の形が違う `ZodError`、ログアウトの失敗など）に分ける純粋な関数。分けるのは状態コードで、本文の `code`（`ApiError.code`）を見るのは、同じ 409 でも直し方が違う `limit_reached` だけ。ほかに同じ状態コードの中を `code` で分けるのは呼ぶ側が決める（ホストの追加の 502 `github_unavailable`）。画面は `ApiError` の `status` を直接見ず、これを通す
- `ActionError` は、操作（保存・作る・部屋を作る・消す・ログアウト）のボタンのそばに出す `<p>`。文は呼ぶ側が渡す。`failed` は必ず渡し、「〇〇できませんでした。もう一度押してください。」のように、やり直し方まで書く（`conflict`・`unavailable`・`other` はこれを出す）。`offline` は既定で「通信できませんでした。つながっているか確かめてから、もう一度押してください。」を出し、`offline` で差し替えられる。401 は既定で「ログインが切れました。ログインし直す」（同じタブの `/login`）を出し、`unauthorized` で差し替えられる。問題セットの編集は下書きを持つので、`LoginLink newTab` で別のタブに開く（このタブで GitHub へ移ると下書きが消える。Cookie はタブで共有される）。404 は `notFound` を渡せばその文、なければ `failed`。`limitReached` も同じで、問題セットの編集は「問題セットは50個までしか作れません。」に、別のタブで一覧（`/admin`）を開くリンクを添える（このタブで一覧へ移ると下書きが消える）。上限の数は protocol の `MAX_QUESTION_SETS_PER_HOST` から出す。404 で何も出さない（一覧を読み直して行が消える）ときは、呼ぶ側が描かない
- `LoadErrorCard` は、画面の中身を読めなかったときに中身の場所に出す `Card`（`destructive`）。問題セットの一覧（`titleAs="p"`、画面の `h1` の下）と、編集画面のルートの `errorComponent`（`titleAs="h1"`、カードが画面の中身のすべて）が使う。401 は「ログインし直す」、`notFound` を渡した 404 は見出し・説明・戻るリンク、ほかは `failed` の見出しと「もう一度読む」（`retry`。query なら `refetch`、loader なら `router.invalidate`）。`offline` のときだけ、見出しの下に「通信できませんでした。つながっているか確かめてください。」を添える
- オフラインで押した操作は、すぐ失敗させて `ActionError` に出す（#332）。`router.tsx` の `QueryClient` の `defaultOptions.mutations.networkMode` を `'always'` にし、mutation ごとには書かない。TanStack Query の既定の `'online'` では、オフラインのあいだ mutation が `paused`（`isPending` のまま）になり、誤りも出ずに止まって、つながったときに勝手に送られる。部屋を作る・消す・外すが押した覚えのない時に通り、画面が移るのを防ぐ。`'always'` はオンラインかどうかを見ずに `fetch` を呼び、`fetch` が `TypeError` で落ちる。`paused` に入らないので、つなぎ直しても送り直すものはない（2026-11-29 に TanStack Query のソースで確かめた）。問い合わせ（queries）は既定の `'online'` のままにし、オフラインのあいだは止めて待ち、つながったら読み直す（`refetchOnReconnect`）
- `error` はどちらも `unknown` で受ける。ルートの `errorComponent` の `error` が `unknown` なので、そのまま渡せる
- どちらも `<Link>` を含むので、部品のテストは `test/render-in-router.tsx` の `renderInRouter` で、根のルートだけの router の中で描く。Storybook には router がないので、ストーリーは置かない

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
  - 画面のファイルの一覧: `test/screen-files.ts` はストーリーを外す。部品の使い方の例を、`font-roles.test.ts`・`color-roles.test.ts` が画面の class の使い方として数えないようにする（`test/screen-files.test.ts` が確かめる）
- 本番に入っていないことは、ストーリーと `preview.tsx` にだけある class（`mt-[1234px]` など）を一時的に足して `vite build` と `storybook:build` を動かし、`dist/client` に出ず `storybook-static` の CSS に出ることで確かめた（2026-11-07）。CI では `storybook.yaml` がビルドを確かめる。必須のチェックではない（[operations.md の「ルールセット」](operations.md#ルールセット)）
- `test/stories.test.tsx` が煙テスト。`test/story-files.ts` の `import.meta.glob` で `src` のすべてのストーリーを読み、`setProjectAnnotations(preview)` で Storybook と同じデコレータと globals を当てて、jsdom に1回ずつ描く。描くときに例外を投げないこと、デコレータの箱の中が空でないこと、`globals.surface` が `stage` のものだけが `.stage` の中に描かれることを確かめる。`make check` に入る
- `test/story-files.ts` の glob は、型引数を付けずに書き、型は `as` で付ける。vitest 5 の `fsModuleCache`（既定で有効）は、変換した結果を `node_modules/.vitest-cache` に残し、glob のすぐあとに丸かっこが続くファイルだけを外す。`glob<型>(…)` と書くと、そのときのファイルの一覧が残り、足したストーリーを煙テストが描かないまま通る（vitest 5.0.5 で確かめた、2026-11-08）。node で動く `test/story-files.test.ts` が、glob の結果とディスクのファイルの一覧がそろうことを確かめる
- 型は、`.storybook/main.ts`・`vite.config.ts` を `tsconfig.node.json`、ブラウザで描く `.storybook/preview.tsx`・`test/stories.test.tsx`・`test/story-files.ts` を `tsconfig.app.json` で確かめる。`test/story-files.ts` は node のテストからも読むので、`/// <reference types="vite/client" />` で glob の型を持ち込む

## 部屋の WebSocket

- 部屋の WebSocket に触れるのは `src/realtime/` だけ。`connectRoom`（`client.ts`）は、どのメッセージも protocol の `serverMessageSchema` で decode し、読めないものは捨てる。知らないフィールドは取り除く
- つなぎ直し: `shouldReconnect`（`reconnect.ts`）は、アプリのものでないコード（1001、1006、1011…）ならいつもつなぎ直し、4xxx のうちでは `join_timeout` と `connection_limit` のときだけつなぎ直す。ほかの 4xxx では `onStatus('closed', code)` で止まる。クライアントの側で `close()` したときは、つなぎ直さない
- `reconnectDelay` は 500 ms から倍にしていき、30 s で止める。ゆらぎ（×0.5〜1）を入れる
- 待ち時間の `attempt` は、`joined`/`resumed`/`hostReady` のときだけ0に戻し、`open` では戻さない。DO は上限を超えた接続を、いったん受け入れてから 4503 で閉じて断るため
- `playerHello({ name?, token })` は、`join` を1回だけ送り、そのあと開くたびに `resume` を送る。こうすると、返事が届かなかった `join` も `resume` でつなぎ直せる。`name` がないときは `resume` から始める（保存した秘密を持ったまま再読み込みしたとき）

## 部屋のストア

- `room-store.ts` の `createRoomStore()` は、部屋ごとに1つの `zustand/vanilla` のストアを作る（全体で1つのストアは持たない）
- 純粋な関数 `applyServerMessage` が、メッセージごとに状態を決める。今の問題に関わるもの（選択肢、自分の回答、①②③）は、すべて `question` に入れ、`questionShown` で置き換える。別の `questionId` のメッセージは古いものとして捨てる
- `joined`/`resumed`/`hostReady` は `room` を置き換え、`questionIndex` が違えば `question` を捨てる

## 接続を開く場所

- 部屋の接続は、ルーティングと利用者の操作に結びつけ、`useEffect` には結びつけない。StrictMode が、DO へ捨てるための接続を開いてしまうため。コンポーネントは zustand のストアを描くだけにする
- `/r/$roomId` の `beforeLoad` は、ID が protocol の `roomIdSchema` に通らなければ `notFound()` を投げる。`loader` は、訪れるたびに1つの `createPlayerRoom`（`features/player/player-room.ts`）を作る（`gcTime: 0`、`shouldReload: false`）。`onEnter` は `resumeSaved()` を、`onLeave` は `leave()` を呼ぶ
- 「参加する」の送信が `join(name)` を呼ぶ。そのため、接続は名前を入れたあとで開く（ADR 0004 の、未確認の接続の 10 s のタイムアウトのため）

## 回答者の参加

- `player-room.ts` の `join` は、つなぐ前に秘密を作って保存する（`token-storage.ts`、キーは `zubakui:room:<roomId>:token`）。`join` か `resumeSaved` のたびに、`connect` が新しい部屋のストアを作る。自動のつなぎ直しは `connectRoom` の中でソケットを開き直すだけで、同じストアを使い続ける
- つなぎ直さずに閉じたときは、`closed` が、秘密を消すかと入口の画面に移すかを決める。秘密を消すのは、`rejectionOf` が選んだ閉じ方と、どの段階でも `room_ended` のとき。画面を移すのは、`rejectionOf` が選んだ閉じ方のときだけ
- `rejectionOf` は、秘密がもう役に立たず、入り直してもらう閉じ方（`name_taken`、`resume_failed`、`room_full`、`room_not_found`、それに `joined` の前の `join` への `room_ended`）を選ぶ。純粋な関数 `entryAfter` が次の入口を選ぶ。前の2つなら名前の入力欄、あとの3つなら `full`/`not_found`/`ended` の画面
- 終わった部屋への `join` は、満員と同じく DO に行が作られないので、秘密を消す。残すと、読み込み直したときに `resume` で入った人と見分けられなくなる。`rejectionOf` には、`join` を送ってまだ `joined` を受け取っていないか（`joinPending`）を渡す
- `full`/`not_found`/`ended` の画面は `RefusedScreen` が出す。「参加する」のあとに画面が替わるので、見出しと本文を急ぎで読み上げ、入口（`/`）へのリンク（`TopLink`）を置く。押した「参加する」は「部屋に入っています…」に替わって消えるので、`MessageScreen` の見出しが落ちたフォーカスを拾う
- 「参加する」を押すと、入力の画面ごと「部屋に入っています…」（`StatusScreen`）に替わり、参加できると待機（`WaitingRoom`）にもう一度替わる。どちらも落ちたフォーカスを `usePickUpDroppedFocus` で拾う。つないでいるあいだは文、参加できたら自分の名前の見出し（#334）。処理中も入力の画面を残して「参加する」を `pending` にする形はとらない。`JoinForm` は `PlayerPage` の `form` の分かれ道にあり、`InRoom` の中とは木の位置が違うので、残しても作り直されてフォーカスが落ちるため
- 名前がかぶって入力欄に戻ったときは、作り直した `JoinForm` が誤りを出した名前の欄にフォーカスを入れる（#331）。誤りが欄の説明として読まれ、そのまま打ち直せる。`resume_failed` は開いたときの `resume` で起きるので、押した操作のあとではなく、フォーカスは動かさない
- 入ったあとの `room_ended` と `resume` への `room_ended` は、秘密を消すが、部屋の画面にとどまる（#362）。部屋が終わると `resume` も `room_ended` で閉じられ、秘密はもう使えない。残すと、共用の端末に、どの部屋に入ったかの記録が残る。手元の最終順位と終わりの知らせは、メモリの部屋のストアから `ConnectionNotice` が出すので、秘密は要らない。消したあとに読み込み直すと、名前の入力から `join` で断られ、`ended` の画面（「もう参加できません」）になる。#338 が決めたとおりで、文は正しいまま
- 部屋が終わる前にタブを閉じて戻らなかった人は、`room_ended` を受け取れないので、秘密が残る（[threat-model.md の受け入れたリスク](../security/threat-model.md#終わる前に離れた回答者の秘密が端末に残る)）
- `replaced` は秘密を残し、部屋の画面にとどまる。`ConnectionNotice` がそれを出す。消すと、あとから開いたタブが読み込み直したときに戻れなくなる。localStorage はタブのあいだで共有されるので、あとから開いたタブが部屋の終わり（`room_ended`）を受け取れば、一緒に消える
- 送り続けて閉じられた 4429 `message_violation`（[backend.md の「送り続ける接続を切る」](backend.md#送り続ける接続を切る)）も秘密を残す。参加者の行は DO に残っているので、`ConnectionNotice` の「ページを読み込み直してください」のあと、秘密を localStorage に保存できていれば、読み込み直して `resume` で戻れる。保存できなかった端末（`persisted: false`）では秘密がメモリにしかないので、読み込み直すと戻れない（待機の画面の `WaitingRoom` が、入ったときにそれを知らせている）。正しい端末で起きるのは、画面と API の版がずれたときくらいで、読み込み直すと新しい画面になって直る
- localStorage が例外を投げたら、秘密はメモリにだけ置き（`persisted: false`）、`WaitingRoom` が「再読み込みすると戻れない」と知らせる

## 部屋の終わり

- `shared/results/room-end.ts` の純粋な関数 `roomEndOf(state)` が、`room_ended` で閉じたあとに残ったストアを読み、次の3つに分ける。`after_final`（段階が `final` で `finalRanking` がある）、`midway`、`not_entered`（`room === null`。DO に `room_ended` で断られたので、どこで終わったかが分からない）。回答者の `not_entered` は、終わったときにつながっておらず、あとで読み込み直した参加者だけになる。DO は `resume` の秘密を部屋の終わりより先に確かめ、行と合ったときだけ `room_ended` で閉じるため。終わったときにつながっていた参加者の秘密は消えているので、読み込み直すと `join` の道に回る。`join` が DO に届く前に離れた人の秘密（行がない）は `resume_failed` で消え、名前の入力に戻る。参加していない人の `join` は、`rejectionOf` が `ended` の画面に移す
- `after_final` では、`ConnectionNotice`（最終順位の上の帯）と `HostPage`（`HostControls` のかわりに `HostEndedBar`）のどちらも最終順位を残す。それ以外では、お知らせが画面を置き換え、回答者には入口へのリンク（`TopLink`）を置く。`after_final` の帯には置かない。離れると、手元の最終順位も消えるため
- 部屋の DO は、終わった部屋に結果を返さない（#338）。最終順位は、終わったときに開いていた画面にしか残らないので、`after_final` の帯は「読み込み直すと見られなくなる」と言い、画面を撮っておくよう案内する。`not_entered` は「結果はもう見られない」と言う
- 文言で「結果は画面に出ている」とは言わない（F17）
- `ConnectionNotice` は、つながっている間も終わったあとも、同じ `<>{banner}{children}</>` の形を返す。こうすると順位の表が作り直されず、スポットライトの動きがもう一度始まらない

## 回答の画面

- `PlayerPage` は、`lobby` では `WaitingRoom` を、`question` からは `QuestionView`（`questionId` を key にする）を、`myResult` が届くまで出す。そのあとは `ResultView` が引き継ぐ（[結果の画面](#結果の画面)）
- `features/player/QuestionView.tsx` は段階を振り分けるだけにする。問題の番号と問題文は `QuestionFrame`、回答までの時間と締切の知らせは `AnswerFooter` が、props だけで描く
- `QuestionView.tsx` の中の `Answering` は、`accepting` の間だけある。`useCountdown` で残りを数え、押したときの計測と2回押しの防止は `useAnswerPress`（`use-answer-press.ts`）に任せる。`Answering` ごと作り直されるので、`retryQuestion`（同じ `questionId` で `question` へ戻る）で、2回押しを防ぐ ref と始まりの時刻が捨てられる
- `useAnswerPress` は、押した時刻（`performance.now()`）をイベントの中でだけ読む。`useCountdown` の `startedAt` が決まる前と締切のあとは送らない。2回押しは ref で止める。state は次の描画まで変わらないので、同じフレームの2回目を止められないため
- 始まりの時刻は、`useLayoutEffect` から頼んだ `requestAnimationFrame` の中で取り、`limitMs - remainingMs` だけ前にずらす。こうすると、問題の途中でつなぎ直した回答者も、本当の始まりから測れる
- `shared/countdown/answer-timer.ts` の `elapsedMsAt` は、ms の単位で切り捨てる。サーバーは 0.01 s で切り捨てるので、四捨五入すると 1009.6 ms が 1.01 s になってしまう
- 残り時間は、`setTimeout` で1秒の切れ目ごとに描き直す。こうすると、遅れることのある DO の alarm を待たずに、0 ちょうどでボタンを閉じられる
- 押したらすぐに回答済みとして出し、`answerAccepted` が届いたら時間を置き換える。`player.answer` は `client.send` の真偽値を返し、`false` のときはボタンを押せるままにする
- 押したボタンは消えるので、`AnsweredList`（`tabIndex={-1}`、名前は「あなたの回答」、回答していなければ「選択肢」）が作られたときに1回だけフォーカスを受け取る。それは `focusList`（`pending !== null`。この画面で押したとき）のときだけで、つなぎ直しや締切のあとには受け取らない。フォーカスした一覧は選んだ選択肢を読み上げないので、読み上げでそれを伝える
- 残り時間は、ホストの受け付け中のステージと `useCountdown`（`shared/countdown/use-countdown.ts`）を共有する
- 残り時間の棒は `TimeBar`（`shared/countdown/TimeBar.tsx`）を共有し、`variant` で太さを変える。`TimeBar` は数えず、`useCountdown` の返す `bar`（残りの割合と縮む時間）を受け取るだけにする。`bar` は `timeBarOf`（`shared/countdown/time-bar.ts`）が作る。次に描き直すときの割合へ、それまでの時間をかけて縮めるので、棒は秒の変わり目を待たずになめらかに減る
- 棒は `components/ui` の Progress（Base UI の `Progress`）にしない。Progress は必ず `role="progressbar"` と `aria-valuenow` を出すが、棒は横の残りの秒数と同じことを言うだけなので `aria-hidden` にしている。また progressbar は値が最大のときを完了（`data-complete`）とみなすので、満タンから減るカウントダウンでは、受付を始めた瞬間が完了になってしまう

## 結果の画面

- `shared/results/` の `QuestionResult`（回答者の ①）、`MyPosition`、`FastestCorrect`、`StandingsRanking`、`FinalRanking` は、protocol のメッセージを描くだけにする。順位、同点、得点、切り捨てた `elapsedMs` は、どれも DO から来る
- 画面は `StandingsRanking.tsx` と `FinalRanking.tsx` を直接読む（再 export だけの入口は置かない）。`FinalRanking` の2位から下の行は `RankRow` にし、`variant` と `emphasis`（2位と3位の札の `podium`、4位から下の行の `rest`）と `isMe` を受けて、クラスを自分で決める。呼ぶ側にクラスの文字列を渡させない。3つの部品とも、`variant` ごとのクラスは `cva` で書き、共通のクラスは `cva` の最初の引数に入れる。順位と点の字体（投影だけ `font-numeral`）は `RankRow.tsx` の `numeralVariants` を3つの部品で共有する
- 共通の部品は `variant: 'projector' | 'mobile'` を受け取り、バリアントごとのクラスの表を省かずに書く。Tailwind はクラス名を文字列のまま探すため。新しい表は `cva` で書く（`shared/status/`）。oxfmt は `cva` の引数の class を並べ替えるが、定数のオブジェクトに入れた class は並べ替えない
- `projector` は vw のトークン（`text-stage-*`、`text-timer`、`text-hero`、`p-stage`）を使う。`mobile` は決まった大きさを使い、`md:` のクラスは使わない。PC のブラウザでは、`max-w-md` の列の中でもそれが効いてしまうため
- `meId` を渡すのは回答者だけで、自分の行を目立たせる
- 秒は scoring の `formatSeconds` で書き、別の書き方の関数を作らない
- 選択肢のコメント（F20）は、投影の正解発表の `AnswerDistribution` だけが `revealed.choiceComments` から出す。`revealed` はホストにだけ届くので、回答者の `QuestionResult` には出しようがない。各選択肢の行の中で、選択肢の文の下に `<p>` で置き、正解発表で見出しへフォーカスが移ったあと、行と一緒に読まれるようにする。文字のまま出し（Markdown にも改行の分割にもしない）、空文字の選択肢には何も出さない。配列が選択肢より短くても（protocol の既定は空の配列）、足りない番号は空として扱う。`md` 未満では `hidden md:block` で出さない（[docs/design/README.md](../design/README.md#選択肢のコメント)）
- `goalOf` が「次の目標」の行を作る。4位より下では順位の数を出さない
- `ResultView` は ① と ② を重ねて出し、③ は単独で出す。`PlayerPage` は `final` で `FinalRanking` を出す

## ページタイトル

- どのルートも `head: () => pageTitle('<画面名>')` を書く（`src/lib/page-title.ts`、「<画面名> | ズバクイ」）（#109）。`__root` が `<HeadContent />` を描き、既定は `pageTitle('ページが見つかりません')` にする。ない URL はこれを出す（入口は「はじめに」）。いちばん内側のルートのタイトルが勝つ
- `beforeLoad` で `notFound()` を投げる経路（部屋の2つ）は、`head: pageTitleUnlessNotFound('<画面名>')` にする。TanStack Router は notFound の経路の `head` も呼ぶので、`pageTitle` のままだと 404 の画面に「クイズに参加」が付く。`match.status` が `'notFound'` のときはタイトルを返さず、`__root` のものを残す（#339）
- タイトルには、部屋の ID、回答者の名前、問題セットの名前を入れない（S3）
- React 19 は、ルートの `<title>` を `index.html` の `<title>` より前に入れる。`index.html` のほうは、JavaScript が動く前の代わりとして残る
- ルートのテストは `document.title` を `waitFor` で確かめる。`csp.spec.ts` は、`HeadContent` がインラインのスクリプトやスタイルを足さないことを確かめる

## ホストの部屋

- `/rooms/$roomId/host`（`features/host/`）: 問題セットの一覧の `CreateRoomButton`（`features/admin/`）が `createRoom`（`src/api/rooms.ts`）を呼び、`roomId` を持ってそこへ移る
- 部屋の作成の応答を待つあいだに一覧を離れたら（部品が消えたら）、できた部屋へは移さず、知らせもしない（#328）。自分で離れたのに連れ戻さないため。できた部屋は、一覧へ戻ると「進行中の部屋」に出るので、入りたければそこから入れる。部屋の ID は推測できず（S3）誰にも届かないので、使われないまま残っても害はない。移るのは `mutate(undefined, { onSuccess })` に渡したコールバックで、`useMutation` のオプションの `onSuccess` には書かない。前者は部品が消えると呼ばれず、後者は消えても呼ばれる（TanStack Query の Mutation Side Effects。2026-11-15 に確かめた）。404 で一覧を読み直す `onError` は、離れたあとでもしてよいのでオプションに残す。問題セットの保存（`use-question-set-save.ts`）も、移るのは `mutate` 側で行う
- `beforeLoad` は、`requireHost` より先に `roomIdSchema` を確かめる。そのため、形の悪い ID で `get-session` を呼ぶことはない
- loader は1つの `createHostRoom`（`host-room.ts`）を作り、回答者と同じく `onEnter`/`onLeave` が `connect`/`leave` を呼ぶ。ホストは最初のメッセージを送らない
- 参加の URL は `roomJoinUrl(roomId, location)` で、API の `joinUrl` と同じ値（同じオリジン、ADR 0006）。そのため、再読み込みしても出せる
- `JoinQrCode` は、その URL の QR を uqr の `boolean[][]`（`ecc: 'M'`、`boostEcc`、`viewBox` の中に4モジュールの余白）から描く。純粋な関数 `qrPathOf`（`qr-path.ts`）が作る1つの JSX の `<path>` にし、`innerHTML` で SVG の文字列を入れることはしない
- 待機画面（`HostLobby`）は投影する画面で、やることは QR を読むことだけなので、QR を主役にする。1920×1080 と 1440×900 では、下の進行の帯まで含めてスクロールなしの1画面に収める（#335）
  - QR の大きさは `clamp(12rem,min(21vw,36vh),28rem)`。幅だけで決めると、横に長い画面で高さがはみ出す
  - 参加用の URL は64桁の ID を含んで長く、手で打つ人はいない。QR の下にカードの幅いっぱいで `text-stage-label` の補足の色で出す（1920 で2行）。人に送るときは「URL をコピー」を使う
  - 参加者の名前は `name-clip`。30人までは、チップを `max-w-[10em]` にして折り返す。上限の幅のチップでも、投影の列に1行3人は入るので、10行で収まる。31人からは `grid-cols-[repeat(auto-fill,minmax(6em,1fr))]` の格子（1440・1920 とも5列）にし、名前の長さにかかわらず50人を10行に収める。切り替えの人数は `HostLobby` の `LOOSE_MAX_PARTICIPANTS`
  - 少ない人数でも格子にすると、場所が余っているのに名前が約5文字で切れるので、人数で切り替える
  - `e2e/host-lobby-fit.spec.ts` が、ふつうの名前に長い名前を1割まぜた50人と、全員が上限の32文字の名前の30人・50人で、高さを測る
- ③ 途中経過（`StandingsRanking`）の投影の行は、見出しと同じ `text-stage-title`。列の幅（`col` の `em`）は表の文字の大きさで決まるので、大きさは表全体に付け、列の名前（`thead`）だけを `text-stage-label` に戻す。10行でも 1440×900 の1画面に収まる
- ③ 途中経過の各行の順位の変化（▲幅・―・▼・NEW）は、順位の数字と同じセルに置く（#433）。どの印にするかは protocol の `rankChange` の `kind` だけで分け、画面は前の順位と比べない。`null`（第1問）なら何も出さない。記号は `aria-hidden`、文は `sr-only`（`MyPosition` の ▲ と同じ形）。大きさと色は `rankChangeVariants` の1つの `cva` に `variant`×`kind`×`isMe` の組で全文を書き、自分の行では色のクラスを付けない。順位の列は `w-[6.5em]` で、一番広い「10位 NEW」が回答者画面の 14px でも入る
  - 通しの E2E は3問で、途中経過を出せるのは第1問のあとだけ（全員 `null`）なので、印は部品のテストと route のテスト（`FakeRoomServer`）で確かめる
- ホストが持ち主でない部屋、ない部屋、終わってから7日で片づいた部屋（[backend.md](backend.md#部屋の寿命と片づけ)）は 4404 で閉じ、`HostConnectionNotice` が「部屋が見つかりません」と一覧へ戻るリンクを出す
- `HostPage` は、映す部分（`lobby` では `HostLobby`、そのあとは `HostStage`）を、`HostControls` の帯（`sticky bottom-0`）の上に重ねる
- 問題セットの一覧（`/admin`）の上に、`OpenRoomList`（`features/admin/`）が「進行中の部屋」を出す（#337、[ADR 0018](../adr/0018-list-open-rooms-in-d1.md)）。`GET /api/rooms`（`openRoomsQueryOptions`）を `/admin/` の loader が問題セットと並べて先に読み、行ごとに題名・段階（`参加の受付中`・`第N問 / 全M問`・`最終ランキング`）・参加者の数・作った時刻（日本の時刻）と、`/rooms/$roomId/host` への「進行に戻る」を出す。部屋の ID は文字として出さず、リンクの行き先にだけ入れる（S3）。開いている部屋が無い・読んでいるあいだは、節ごと出さない
  - 2つの節を見分けられるよう、問題セットの並びにも「問題セットの一覧」の `h2` を付け、どちらの行の題名も `h3` にする。部屋の題名は問題セットの題名を写すので、同じ文字の見出しが2つ並ぶことがある。テストで行を探すときは、節（`region`）の中に絞る
  - 読めなかったら、節の中に `LoadErrorCard` を出し、問題セットの一覧はそのまま出す。401 では節を出さない。問題セットの一覧が同じ「ログインが切れました」を出すので、同じ知らせを2つ並べないため
  - 部屋の状態は API が部屋ごとに DO に尋ねて返すので、`staleTime` は既定の0のまま、一覧を開くたびに読み直す
  - 部屋を作れたら、`CreateRoomButton` の `useMutation` 側の `onSuccess`（部品が消えても呼ばれる）で部屋の一覧を無効にする。応答を待つあいだに一覧を離れて戻ると、戻ったときの読み込みは作る前の空の一覧で、`mutate` に渡した `onSuccess` も呼ばれないため。一覧を開いたままなら移る前にもう1回読む（DO の要求を部屋の数だけ使う）が、部屋を作るのはまれなので受け入れる。読み終えるのは待たない（Promise を返すと、進行の画面へ移るのが読み終えるまで遅れる）
  - 部屋の数の上限（409 `limit_reached`、`MAX_ROOMS_PER_HOST`）で断られたら、ボタンの下の `ActionError` で、「進行中の部屋」から使わない部屋に戻って終えるよう伝える。別のタブや端末で作った部屋もその一覧で選べるよう、`onError` で部屋の一覧を無効にする
- 部屋が開いているうちに進行の画面を離れかけたら確かめる（#337）。`HostScreen` が `useBlocker`（`withResolver`）を持ち、止めたら操作の帯を `HostLeaveBar`（`ConfirmDialog`）に入れ替える。「進行に戻る」に初めからフォーカスし、部屋は開いたまま残って一覧から戻れることを添える。編集画面の「保存していない変更があります」と同じ形
  - 止めるのは、接続が `open` で部屋の要約が届いているあいだだけ。届く前は帯を出す場所が無く、つなぎ直しているあいだは画面が `inert` で帯を押せない。部屋が終わったか断られて閉じたら、戻れる部屋が無いので止めない
  - 確かめているあいだに止めなくてよくなったら、止めていた移動を `reset` で取り消し、移らずに留まる（選んでいる途中で勝手に画面を変えないため）。`useBlocker` の `disabled` も部品が消えることも、止めた移動の Promise を解かないので、放っておくと URL は戻った先、画面は進行のまま残る。画面が残る場合（最終ランキングのあとに別のタブで部屋が終わると、`HostConnectionNotice` は画面を作り直さずに残す）は、描画ですぐ確かめの帯を外して effect で取り消す。画面ごと消える場合（つなぎ直しや途中で部屋が終わると、木の形が変わって `HostScreen` が作り直される）は、`blocked` のあいだ effect の cleanup に置いた `reset` で取り消す。「離れる」のあとに cleanup の `reset` が呼ばれても、解いた Promise をもう一度解くだけで何も起きない
  - タブを閉じる・読み込み直すときは、`useBlocker` の `enableBeforeUnload`（既定で有効）がブラウザの確かめを出す。文は変えられない
  - TanStack Router は、ブラウザの「戻る」をブラウザの履歴の `popstate` の中で止める。メモリの履歴の `back()` は blocker を通らないので、「戻る」のテストは `createBrowserHistory`（jsdom の履歴）で書く。進行の画面へは、その履歴の `push` と `flush` で移る。`pushState` で直に積むと TanStack の履歴の番号が付かず、取り消すときに `go(0)` になって、ブラウザの履歴の位置が戻らない（`window.location` も確かめる）

## ホストの進行とフォーカス

`features/host/` の `HostControls.tsx`、`host-commands.ts`、`HostStage.tsx` と `stage/` にある。

- `forwardCommandsOf(room)` は、先へ進む操作をボタンの順に並べ、`canSend` が通すものだけを残す。最後のものが主ボタンになる
- やり直しと終了はいつも出す（やり直しは締切のあとは押せない）。送る前に、その場で確かめる（`role="alertdialog"`）。`window.confirm` は残り時間と接続を止めてしまうので使わない
- 最終ランキングのあとは進む操作がなく、右の主ボタンの場所が空になる。そこで、右に「部屋を終える」を主ボタンとして出し、左のやり直しと終了は出さない（もうやり直せず、同じ操作を2つ並べない）。説明の文は「部屋を終えても、最終ランキングは画面に残ります」。終えても `after_final` で最終ランキングが残るので（[部屋の終わり](#部屋の終わり)）、見せ続けるために終えるのを待たなくてよい。フォーカスはほかの段階と同じく見出しへ移し、この主ボタンへは移さない（#336）
- 受付中に全員が答えたら（`progress` の `answeredCount` が `participantCount` に届き、参加者が1人以上）、説明の文を「全員が回答しました」に替える。自動では締め切らず、締め切るかはホストが決める。`HostPage` は今の問題の `progress` を `HostControls` に渡す（#336）
- `HostPage` は `HostControls` を `phase:questionIndex` で key にする。そのため、開きかけの確認は段階が変わると残らない
- 作り直しで押したボタンが消えるので、`HostPage` は `host.send` を包む。送れて、`stageAfter`（protocol の `transition`）が段階か問題が進むと言えば、その行き先のステージを `pendingFocus` に足す。リストにするのは、② の帯では、どちらの返事も来る前に「途中経過」と「次の問題」を押せるため
- `phase`/`questionIndex` の `useLayoutEffect` が、純粋な関数 `settleFocus` を動かす。新しいステージに合う最後のものまで待っているステージを使い切り、その見出しにフォーカスを当てる（`headingRef`、`tabIndex={-1}`。映すので outline は出さない。出題・受付中・① の見出しは `StageHeading`（`stage/StageFrame.tsx`）の1か所で書き、結果の部品は `headingRef` を受け取れる）（#111）。最後に合ったものを使うのは、2つのステージが1回の描画にまとまったときと、同じ操作を2回送ったときのため
- 合うものがなければ全部捨てる。こうすると、断られた操作を通ったものと取り違えず、ほかのタブのあとの操作に合ってしまうこともない。締切を過ぎた `retryQuestion` には、`invalid_state` より先に `revealed`（`closeAnsweringIfDue` から）が届く。DO は1つの接続のメッセージを順に処理するので、本当に起きたステージはいつもエラーより先に届き、`error` を扱う必要はない
- 主ボタンにはフォーカスを当てない。Enter をもう1回押すと、① を飛ばして ② へ進んでしまう
- alarm での締切、ホストの部屋の予備のタイマー、ほかのタブの操作では、フォーカスを動かさない
- `reconnecting`/`closed` になったら印を消す。つなぎ直したあとの送り直しでは、ホスト自身の操作とほかのタブの操作を見分けられないため。今は `HostConnectionNotice` の木が変わることで、たまたま `HostScreen` が作り直されるが、それに頼らない
- 確認は帯の中に `ConfirmDialog` で出す。開いたときに「やめる」にフォーカスを当て、Esc で閉じ、作り直さずに閉じたときは開いたボタンへフォーカスを戻す（`useConfirm`。[UI の部品](#ui-の部品)）
- 一覧の「部屋を作る」で移ると、押したボタンは一覧ごと消え、「部屋につないでいます…」（`StatusScreen`）が文でフォーカスを拾う。`hostReady` で待機（`HostLobby`）に替わると、部屋の名前の見出しが拾う（#334）
- 離れる確かめで「進行に戻る」を押すと、帯が操作に戻り、押したボタンと一緒にフォーカスが `body` へ落ちる。`HostPage` は `blocker.status` が `blocked` から戻った描画のあとで、いま映している段階の見出し（`headingRef`。待機では `HostLobby` の題名）で拾う。`reset` は止めた移動の Promise を解くだけで、帯が戻るのはそのあとの描画なので、押したときには移さない
- 「部屋を終える」を確かめて部屋が終わると、操作の帯が `HostEndedBar`（最終ランキングのあと）か `MessageScreen`（途中で終えたとき）に替わり、フォーカスが `body` へ落ちる。どちらも「この部屋は終わりました」の文（見出し）で拾い、何が起きたかを先に読ませる。次の Tab で「問題セットの一覧に戻る」へ進む（#331。[文字と余白とフォーカス](#文字と余白とフォーカス)）
- `HostStage` は段階を振り分けるだけにし、出題・受付中・① は `stage/` の `QuestionStage`・`AcceptingStage`・`RevealedStage` が、問題の番号の帯（`StageFrame`）の中に描く。`AcceptingStage` は `useCountdown` を呼んで残りを数えるだけで、描くのは props だけで見た目が決まる `AcceptingStageView`（ストーリーにするのはこちら）
- ① は `AnswerDistribution`（`shared/results/`）で描く（映す画面だけなので `variant` はない。棒は回答した人のうちの割合で、回答が0なら `NaN%` にせず棒を描かない。ブラウザは `NaN%` を捨てるため）。②③ と最終順位は T28 の `projector` の部品で描く
- 選択肢の色（省かずに書く）は `shared/results/choice-colors.ts`、`ChoiceNumber` は `shared/results/choice-style.tsx` にあり、受け付け中のステージと ① で共有する。色を JSX のないファイルに分けるのは、node で動く `test/contrast.test.ts` が棒の不透明度を読むため（`test/` の tsconfig は JSX を読まない）

## 締切の予備のタイマー

- `host-room.ts` は、`answeringStarted` のたびに、その `remainingMs` のタイマーを掛ける。時間が来て、ストアがまだその問題を受け付け中なら `closeAnswering` を送る。DO の alarm が遅れたときの予備
- ホストは受け取ってから数え始めるので、DO の締切より前に閉じることはない。2つ目のホストのタブが重ねて送ったものは `invalid_state` になる
- タイマーは `reconnecting`/`closed` で消す。切れている間に見逃したやり直しや最初からの出し直しで締切が動くうえ、古いタイマーが `hostReady` と送り直しの `answeringStarted` の間に動きうるため

## 音

- F18 の音（`shared/sound/`）は、Web Audio の発振器で作り、音のファイルは使わない
- `createSoundCues`（純粋で、接続ごとに1つ）が、メッセージを合図に変える。`questionShown`（やり直しも）→ 出題、① → 締切、その 0.7 s あと（`AudioContext` の時計で）に `reveal`（ホスト）か `correct`/`incorrect`（回答者。回答していなければ締切だけ）
- `joined`/`resumed`/`hostReady` のあとは、そのスナップショットの段階のメッセージが届くまで鳴らさない。DO が流れ全体をまとめて送り直すため。別の番号の `questionShown` が来ても、追いつきを終える
- `host-room`/`player-room` が `onMessage` の中で `sound.play(cues.next(message))` を呼ぶ。コンポーネントの effect では呼ばない
- `createSoundPlayer()` は1つだけルーターのコンテキストに置く。`main.tsx` が `unlockOnGestures(document, sound)` を足す（`click`/`keydown` を capture で、外さずに聞く。iOS で `interrupted` になった context も、次に触れたときに戻る）
- その聞き手は `[data-sound-toggle]` を飛ばす。Chrome では、クリックの中で作った context はすぐに `running` になり、トグルの `onClick` より先に React が描き直す。そのため、クリックを2回扱うと、まだ鳴らせないときの「音を出す」が消音になってしまっていた（jsdom では再現できない）
- 消音は `zubakui:sound` = `off`
- jsdom には `AudioContext` がないので、既定のプレイヤーは `available: false` になり、トグルを隠す。テストは `test/fake-sound.ts` の `FakeAudioContext` か `recordSounds()` を渡す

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

- 列の型を書いていない `grid` の項目は `auto` の列に入り、中の入力欄の本来の幅より縮まないので、390 px ではみ出す。縦に並べる一覧には `grid-cols-1`（`minmax(0, 1fr)`）を使う
- 同じように、`shrink-0` の flex の箱の中の `w-full` のメッセージは、箱をメッセージの1行の幅まで広げてしまう。箱には `min-w-0` を使う
- 画面の下に固定した帯（問題セットの編集の保存の帯）は、流れの外にあるので、ページの下の余白を決め打ちすると、帯の中身（保存の失敗の文・離れる前の確かめ）や幅で高さが変わったときに最後の欄を隠す。`useHeightVariable`（`features/admin/use-height-variable.ts`）が ResizeObserver で帯の高さを測って html の `--fixed-bar-height` に入れ、画面はそれをページの下の余白に、`styles.css` は html の `scroll-padding-bottom` に使う。後者で、キーボードで移った欄も帯の下に隠れない。jsdom は ResizeObserver を持たないので、`test/setup.ts` が何もしない形を置き、高さの変化を確かめるテストは `test/resize-observer.ts` の `stubResizeObserver` で差し替える。管理画面の上の帯も同じ hook で `--header-height` に入れ、toast の位置に使う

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
