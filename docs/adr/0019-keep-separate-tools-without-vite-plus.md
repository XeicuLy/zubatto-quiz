# Vite+ は採らず、vite・vitest・oxlint・oxfmt を別々に固定したままにする

## Status

accepted

## Context

Vite+（npm の `vite-plus`、コマンドは `vp`）は、vite・vitest・oxlint・oxfmt などを1つの版にまとめて同梱し、dev・build・test・lint・fmt を `vp` 1つで動かす道具。npm の記録では 1.0.0 が 2026-09-28 に出て、最新は 2026-12-03 の 1.9.0（2026-12-06 に確かめた）。ライセンスは MIT で、作っている VoidZero は Cloudflare に入った。

この repo は今、vite・vitest・oxlint・oxfmt を別々に入れ、`saveExact` で版を固定している。lint は `.oxlintrc.json`、整形は `.oxfmtrc.json` に書き、層の柵（`oxlint-layers.test.ts`）と Tailwind の class の並べ替えを任せている。1つの Vite で画面と API の Worker を作り（ADR 0006）、web の `vitest.config.ts` は Cloudflare のプラグインを読まないように `vite.config.ts` と分けている（api の `vitest.config.ts` は、Workers のテストに `@cloudflare/vitest-plugin` を使う）。

`vp migrate` は、`vite` そのものを `@voidzero-dev/vite-plus-core` に差し替え、vitest の import と、lint・整形の設定の置き場も変える。文書を読むだけでは相性を決められないので、使い捨てのブランチで試した（#449）。

### 試した結果

2026-12-06 に、main（c14dd6a）から切った手元だけのブランチ `spike/vite-plus` で `pnpm dlx --package=vite-plus@1.9.0 vp migrate --no-interactive` を動かした。ブランチは push もマージもしていない。

- `vp migrate` は成功した。196 ファイル（+982/−690）が変わり、187 ファイルの import が書き換わった（`vite-plus/test` が176、`vite-plus` が12）
  - `pnpm-workspace.yaml` に `catalog`（`vite: npm:@voidzero-dev/vite-plus-core@8.4.0`・`vitest: 5.1.2`・`vite-plus: 1.9.0`）・`overrides`（`vite@*`・`vitest@*`）・`peerDependencyRules`（vitest の `allowAny`）が足され、各 `package.json` の依存は `catalog:` になった
  - `.oxlintrc.json` と `.oxfmtrc.json` は消え、ルートに新しくできた `vite.config.ts` の `lint`・`fmt` に移った。`fmt` はコメントごと移ったが、`lint` のコメント21行はすべて消えた
  - `lint` に `typeAware: true`・`typeCheck: true` と、`vite-plus/oxlint-plugin` の `prefer-vite-plus-imports` が足された
  - Husky と各 `vitest.config.ts` は残り、`AGENTS.md` と `.gitignore` の `.vitest/` が足された
- `vp` 1.9.0 が同梱する版は vite 8.4.0・vitest 5.1.2・oxlint 1.96.0・oxfmt 0.81.0 で、今の repo が固定している版と同じだった。依存には `tsrs@7.1.0-beta.tsrs7` も入った
- peer の警告（`pnpm peers check`）は1件: Storybook 10.6.10 の optional の peer `vite-plus "^0.1.15 || ^0.2.0"` を 1.9.0 が満たさない。main では0件

| 確かめたこと                | main                                         | 移行後（V3 の形）                                                                                                                                                                                                                              |
| --------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fmt:check`                 | 通る                                         | 通る                                                                                                                                                                                                                                           |
| `lint`                      | 通る                                         | 347件で落ちる。`typeAware`・`typeCheck` がルートの tsconfig 1つで型を見るので、パッケージごとの `types`（Workers の型など）が効かない。2つを外すと、`.storybook/vite.config.ts` の `vite` の import（書き換え漏れ）の1件だけになり、直すと通る |
| 層の柵                      | —                                            | `lint` の値は、`prefer-vite-plus-imports` が1つ増えたほかは同じ。違反の import を4つ置くと、同じ文言で止まった                                                                                                                                 |
| `tsc`                       | 通る                                         | 通る                                                                                                                                                                                                                                           |
| `test`                      | 3866件が通る                                 | アプリの側（api 576・api-bundle 6・web 1357 など）はすべて通る。docs-check の6件が落ちる（`.oxlintrc.json` を読むテスト、`catalog:` を範囲の指定とみなす完全固定のテスト、`vite build` の文字、`CHANGELOG.md` の oxfmt の除外）                |
| `storybook:build`           | 通る                                         | 通る                                                                                                                                                                                                                                           |
| `make dev` の `/api/health` | —                                            | 200 `{"ok":true}`（`@cloudflare/vite-plugin` が vite-plus-core の上で2つの Worker を動かした）                                                                                                                                                 |
| `make e2e`                  | 25件が通る                                   | 25件が通る                                                                                                                                                                                                                                     |
| `build:web` の出力          | —                                            | 画面の JS・CSS は同じ。違うのは、絶対パスと pnpm の置き場のハッシュが入る4ファイルだけ                                                                                                                                                         |
| 時間（2回ずつ）             | fmt 0.4 秒・lint 0.5〜0.6 秒・test 48〜51 秒 | fmt 0.6〜1.6 秒・lint 0.8〜1.3 秒・test 55〜57 秒                                                                                                                                                                                              |

V2 の形（`vite` は差し替えず、`vp lint`・`vp fmt`・`vp test` だけを使う）は `vp migrate` が作らないので、上の形から `vite` の差し替えだけを戻して試した（`spike/vite-plus-v2`）。`fmt:check`・`lint`・`build:web`・`storybook:build` は通り、`test` は上と同じ docs-check の5件だけが落ちた。`vite` は本物の 8.4.0 と `vite-plus-core` の2つが入り、web の `tsc -p tsconfig.node.json`（設定ファイルを見る）が TypeScript 6.0.3 の `Debug Failure. False expression` で止まった。

## Decision Drivers

- DD1 検査の結果を変えない: 層の柵・整形の並べ替え・Workers のテスト・E2E・本番のビルドの出力が、今と同じ結果になる
- DD2 本番のビルドの道具の出どころ: 本番の画面と API の Worker を作る `vite` が、どのパッケージから来るか。beta の依存が入らないか
- DD3 移行と保守の手間: 書き直す量（import・テスト・CLAUDE.md・docs）と、今の決まり（完全固定・Dependabot のグループ・mise・Husky）とぶつからないか
- DD4 戻しやすさ: やめるときの手間。上流（Storybook の peer の範囲など）が追いついていない状態を抱えないか
- DD5 得るもの: 採ったときに増えるもの（コマンドと設定がまとまる、速くなる）

## Considered Options

- V1. 採らない: vite・vitest・oxlint・oxfmt を今のまま別々に入れて固定し、`.oxlintrc.json` と `.oxfmtrc.json` も残す
- V2. lint・fmt・test だけ採る: `vite-plus` を入れて `vp lint`・`vp fmt`・`vp test` を使い、lint と整形の設定をルートの `vite.config.ts` に移す。本番の `vite` は差し替えず、`vite dev`・`vite build` のまま
- V3. 全面に採る: `vp migrate` の形をそのまま使う。`vite` を `@voidzero-dev/vite-plus-core` に差し替え、dev・build・preview・lint・fmt・test をすべて `vp` で動かす

## Decision Outcome

採用する選択肢: 「V1. 採らない」。理由: 1.9.0 が同梱する版は今と同じなので、採っても検査の中身（ルール・テスト・ビルド）は増えず（DD5）、速さはむしろ落ちた。移行したままでは lint が347件、docs-check が6件で落ち、手で直したあとにようやく今と同じ結果になった。その一方で、V3 は本番の2つの Worker を作る `vite` を別のパッケージに替え（DD2）、oxlint や vitest の版を上げる順番を vite-plus のリリースに預けることになる（DD4）。V2 は、試した形で DD1 を満たさなかった。

|     | V1 採らない            | V2 lint・fmt・test だけ                                                                                                  | V3 全面                                                                                                                                                                          |
| --- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DD1 | 変わらない             | ✗ web の `tsc` が TypeScript の `Debug Failure` で止まる。lint のコメント21行が消える                                    | 検査・E2E・画面の出力は同じ。ただし移行したままでは lint が347件で落ちる。`typeAware`・`typeCheck` を外し、Storybook の import を手で直す必要がある。lint のコメント21行が消える |
| DD2 | `vite`（vitejs）のまま | 本番は `vite` のまま。開発の依存に `vite-plus-core` と `tsrs` の beta が入り、vite が2つ並ぶ                             | ✗ 本番の画面と API の Worker を作る vite が `@voidzero-dev/vite-plus-core` になる。`tsrs` の beta も入る                                                                         |
| DD3 | なし                   | import 187ファイル、docs-check 5件、`catalog:` と完全固定のぶつかり。`vite` と `vite-plus-core` の版を別々に合わせ続ける | import 187ファイル、docs-check 6件、CLAUDE.md と docs の書き直し、完全固定のテストの書き直し。Dependabot が `catalog` の `npm:` の別名の行を上げるかは確かめていない             |
| DD4 | 戻す必要がない         | 入れるときと同じ量を書き戻す。Storybook の peer の範囲が 0.x のまま                                                      | 入れるときと同じ量を書き戻す。oxlint・vitest の新しい版を、vite-plus が同梱するまで単独では上げられない                                                                          |
| DD5 | 増えない               | コマンドの名前がそろうだけ。少し遅くなる                                                                                 | dev・build・test・lint・fmt が `vp` 1つになる。少し遅くなる                                                                                                                      |

### 見直しの合図

次のどちらかが起きたら、使い捨てのブランチで `vp migrate` をもう一度試し、この ADR を見直す。

- Storybook の peer の範囲が vite-plus 1.x を含み、Cloudflare のプラグイン（`@cloudflare/vite-plugin`・`@cloudflare/vitest-plugin`）が、vite-plus-core を対応する範囲として文書に書いたとき
- Cloudflare（wrangler や Workers のひな形）が、Vite+ を既定の道具にしたとき

## Consequences

- 良い影響: 今の道具・設定・テスト・文書をそのまま使える。本番を作る `vite` は vitejs のパッケージのまま
- 良い影響: oxlint・oxfmt・vitest は、今までどおり Dependabot のグループ（`oxc` など）で別々に上げられる
- 悪い影響: コマンドと設定は別々のまま（`vite.config.ts`・`vitest.config.ts`・`.oxlintrc.json`・`.oxfmtrc.json`）
- 悪い影響: Vite+ だけの機能（`vp run` のタスクのキャッシュ、`vp check`、`vp staged` など）は使わない。試していないので、それで得られたかもしれない速さは分からない
- 対応事項: docs/README.md の ADR の一覧に1行足す。CLAUDE.md の ADR の範囲を `0001`–`0019` にし、この決定を一言足す
- 対応事項: 試したブランチ（`spike/vite-plus`・`spike/vite-plus-v2`）は push もマージもせず、この ADR が入ったら消す
- 見直して V3 にする場合に書き直すもの:
  - コード: 187ファイルの import、`.storybook/vite.config.ts` の import。`lint` から `typeAware`・`typeCheck` を外し、消えたコメント21行を書き戻す
  - テスト: `oxlint-layers.test.ts`（`.oxlintrc.json` を読む）、`pnpm-exact-versions.test.ts`（`catalog:`）、`deploy-workflow.test.ts`（`vite build`）、`release-workflow.test.ts`（oxfmt の除外の置き場）、`links.test.ts`（脅威モデルから `.oxlintrc.json` へのリンク）
  - 文書: CLAUDE.md、`frontend.md`、`operations.md`（Dependabot のグループ、mise）、`docs/security/threat-model.md`、`docs/design/README.md`
  - 決めること: `AGENTS.md` を CLAUDE.md と二重に持たない扱い、Husky の `commit-msg` を残すこと
  - 変わらないもの: `deploy.yaml` は `build:web` がトークンのない step なので、「トークンを読む step は `wrangler` だけ」の決まりは崩れない。`actions.lock` は `setup-vp` を使うときだけ変わる。mise は残せる（`vp migrate` は `packageManager` を足さず、`vp env` を使わなくても動いた）
