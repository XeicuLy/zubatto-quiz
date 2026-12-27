# テストの仕組み

`apps/api` の Workers の実行環境でのテスト、通しの E2E（`e2e/`）、O2 のリハーサル用のボット（`tools/loadtest`）、契約テスト（`tools/contract`）が、どう動き、どこに何があるかをまとめる。決めた理由の大もとは ADR にあり、ここには ADR に書いていない約束と、テストの道具の使い方を書く。

コードを書くときに守る約束は、[CLAUDE.md](../../CLAUDE.md) に1行ずつ残している。この文書はその説明で、見出しを変えるときは CLAUDE.md のリンクも直す。手元での動かし方は [README の「よく使うコマンド」](../../README.md#よく使うコマンド)にある。

## テストを書く基準

テストは、安心してコードを変えられるようにするために書く。次の順に考え、書かない理由が1つでもあれば書かない。今あるテストを残すか消すかも、同じ基準で決める。

1. **壊れたら、テストがなくてもすぐ気付くか。** 気付くなら書かない（例: 必須の環境変数が足りず、起動できない）
2. **気付かないまま壊れたとき、害は大きいか。** 小さいなら書かない（例: 文書のリンク切れ）
3. **動きや、離れた2か所の関係を確かめているか。** 設定の値を書き写しただけなら書かない（例: `interval` が `weekly` であること）

TDD は進め方の1つで、目的ではない。文書と設定には、原則としてテストを足さない。

## Workers のテスト

- `@cloudflare/vitest-plugin`（前の名前は `@cloudflare/vitest-pool-workers`）を使い、DO と D1 をローカルの Workers の実行環境で動かす。眠り（Hibernation）や再起動を試すときは `evictDurableObject` を使う。接続を残すか切るかの違いは [backend.md の「回答者の参加とつなぎ直し」](backend.md#回答者の参加とつなぎ直し)にある
- `env` と `exports` は `cloudflare:workers` から import する。`cloudflare:test` の `env` と `SELF` は非推奨。`cloudflare:test` から取るのは `runInDurableObject` などのテストの道具だけで、テストでないコードで import すると oxlint が落とす
- DO はテストと同じ isolate で動く。そのため `vi.useFakeTimers({ toFake: ['Date'] })` と `vi.setSystemTime` で、DO の中の `Date.now()` も進む。alarm は `runDurableObjectAlarm(stub)` で動かす
- DO の stub の RPC が返す Promise を、`expect(...).rejects` にそのまま渡さない。テストは通るが、vitest が Unhandled Rejection を報告して、実行全体が落ちる。`then` だけを呼ぶふつうの Promise に包む（`room/initialize.test.ts` の `settle`）
- `src/` とテストは Workers の型で、`vitest.config.ts` は node の型（`tsconfig.node.json`）で確かめる。2つを混ぜると、`Request` などのグローバルがぶつかる
- Workers の型（`apps/api` と `apps/web` の `worker-configuration.d.ts`）は `wrangler types` が作るもので、リポジトリに入れない（`.gitignore`）。中身は `wrangler.jsonc` と wrangler の版（その中の workerd の型）だけで決まり、どちらもリポジトリにあるので、いつ作っても同じになる。パッケージの `tsc` のスクリプトが毎回 `wrangler types` で作り直してから確かめるので、CI が古い型で確かめることはない。エディタもこのファイルを読むので、`make setup` が作る。`wrangler.jsonc` を変えたり wrangler を上げたりしたあと、エディタの型を新しくしたいときは次を動かす（`pnpm run tsc` でも作り直される）。oxfmt と oxlint はこのファイルを飛ばす

  ```sh
  pnpm --filter @zubatto-quiz/api run types
  ```

  - 前は生成したファイルをコミットし、`wrangler types --check` で古くないかを確かめていた。`--check` は workerd の版まで比べるので、wrangler を上げる Dependabot の PR が毎回落ち、手で作り直して push すると Dependabot の自動の rebase が止まっていた（2026-11-28 にやめた）。Cloudflare の文書も、コミットするかは任意としている（[TypeScript の文書](https://developers.cloudflare.com/workers/languages/typescript/#generate-types)で、2026-11-28 に確かめた）
  - `tools/docs-check/test/worker-types.test.ts` が、`tsc` のスクリプトの先頭、`.gitignore`、git が追跡していないことを確かめる

- D1 のマイグレーションの当て方と、テストの間で D1 を空にする方法は、[backend.md の「D1 のスキーマ」](backend.md#d1-のスキーマ)にある
- 見えない文字は、ソースにエスケープで書く（`'\u200D'`、`'\u3000'`）。Claude Code の Write ツールは、中身の `\u` のエスケープを文字そのものに変えてしまう。そういうファイルはスクリプトで書くか、書いたあとで確かめる

## HTTP と WebSocket のテストの道具

- HTTP のルートのテストは `test/host-request.ts` を使う。`beforeEach` で `resetHosts`（ホストは `alice` と `mallory`、管理者のホストは `admin`）を呼び、`apiRequestAs` か `apiRequest` で送る。許可リストの行を自分で入れるテストは、`test/auth/create-test-auth.ts` の `allowGithubUser(db, githubUserId, { admin: true })` で管理者にできる
  - `apiRequestAs(userId, method, path, body)` は、そのホストのログイン Cookie と、ブラウザと同じ `Origin` と `Sec-Fetch-Site: same-origin` を付けて送る。状態を変えるルートは `csrf()` がこの2つを見るので、ふつうはこちらを使う（[backend.md の「問題セットと部屋を作る」](backend.md#問題セットと部屋を作る)）
  - `apiRequest(path, init)` は、`init` をそのまま `fetch` に渡すだけで、ヘッダーを足さない。ヘッダーを自分で決めたいとき（ログインしていない要求、別のオリジンからの要求、WebSocket の入口への `Upgrade` 付きの要求など）に使う。これで状態を変えるルートを呼ぶときは、`init` にヘッダーを自分で入れる
- GitHub の API への `fetch` は、`test/github-stub.ts` の `stubGithubUsers`（名前ごとの ID と `type`。表にない名前は 404）か `stubGithub`（要求ごとに応答を返す。投げれば時間切れ）で差し替え、`afterEach` の `vi.restoreAllMocks()` で戻す。vitest-plugin では、テストと `exports.default.fetch` で呼んだ Worker が同じ isolate で動くので、`globalThis.fetch` を差し替えればルートの中の呼び出しにも効き、テストから API への要求は差し替わらない。返す `requests` で、送り先の URL とヘッダーを確かめる
- `test/admin-routes.test.ts` は、`app.routes` から `/api/admin/` の下の経路をすべて拾い、`EXAMPLES` の要求の例で、匿名は 401、一般のホストは 403、管理者は通ることを確かめる。経路を足して例を書かなければ落ち、例を書いて `requireAdmin` を付け忘れれば一般のホストが通って落ちる
- 要求の絞り込みのテストは `test/fake-limiter.ts` を使う。`fakeLimiter(limit)` は鍵ごとに `limit` 回まで通す偽の limiter で、渡された鍵を `keys` に残す。`fetchWithBindings(overrides, path, init)` は、env の binding の一部（`CONNECT_LIMITER`・`ROOM` など）を差し替えて `app.fetch` で送る。`exports.default.fetch` は env を差し替えられないため。本物の binding は時計に合わせた窓で数え、境目をまたぐと数が戻るので、ちょうどの回数で断ることは偽物で確かめる。`vitest.config.ts` は `WRITE_LIMITER` の上限だけを上げている（[backend.md の「要求の絞り込み」](backend.md#要求の絞り込み)）
- WebSocket のテストは `test/room-socket.ts` を使う
  - `newRoom(ownerId, questionCount)`: 初期化した部屋を作る。持ち主は `alice` で、問題は既定で1問。`roomSnapshot.questionCount` は1以上でなければならないため。n 問目は `testQuestion(n)` で、ID は `q-n`
  - `connect` は DO へ直につなぐ。`openSocket` は 101 が返ったかを確かめ、クライアントの側を受け入れる。ほかに `closeOf` と `newToken` がある
  - `messageReader` は、呼んだときからメッセージをためておくので、取りこぼさない
  - `nextOf(socket, type)` は、その種類のメッセージが届くまで、ほかのものを読み飛ばす
  - `drain(socket)` は区切りに `resume` を送り、その `invalid_state` の返事より前に届いたものをすべて返す。確かめ済みの接続（ホストと、入室した回答者）は `resume` をいつも `invalid_state` で断り、状態を変えない。読めない文字列を区切りにすると、部屋の DO が違反として数え、5回で接続を閉じる（[backend.md の「送り続ける接続を切る」](backend.md#送り続ける接続を切る)）。`exchange(socket, message)` は、先にメッセージを送ってから同じことをする
  - `invalid_state` で断られる操作には `exchangeRefused(socket, message)` を使う。断りの返事までに届いたものを、断りも含めて返す。`exchange` では、その断りを区切りと見分けられない
  - `joinPlayer`・`resumePlayer`・`connectHost` は、[backend.md の「回答者の参加とつなぎ直し」](backend.md#回答者の参加とつなぎ直し)にある
- アタッチメントは、`runInDurableObject` の中で `getWebSockets().map(getAttachment)` として読む
- 1つの接続のメッセージは順に処理されるので、`drain` の区切りの返事が来たときには、その前に送った操作が終わっている。`host-commands.test.ts` はこれで、配信のない操作（何も変えなかった操作）のあとの状態を読む
- await する処理（`join`・`resume`）は、最初の返事が届いた時点で終わっている。`drain` は、その返事を読んでから呼ぶ
- `close-question.test.ts` は、50人分の結果を作る時間を `performance.now()` で挟んで、P4 を測る。このテストでは `Date` を偽物にしない
- `openapi-routes.test.ts` は、ルートと `openapi.json` の経路（メソッドと path）のずれだけを見る。サーバーを起こさず `app.routes` を読むので、CI で動く。状態コードのずれは見ない。`CONTRACT_ORIGIN` を設定した CI はないので、それは手元の[契約テスト](#契約テスト)で見る
  - `app.routes` には、`.use()` のミドルウェアが `ALL` として、ハンドラーの前のバリデーターが同じ操作のもう1行として入る。そのため `ALL` を除き、重なりをまとめてから比べる。`:id` は `{id}` にそろえる。サブアプリの `'/'` は末尾のスラッシュなしの `/api/question-sets` になる（hono 4.13.16 で 2026-11-13 に確かめた）
  - `openapi.json` は `packages/protocol/schema/` から相対で JSON として import する。Workers の実行環境ではファイルを `readFileSync` で読めないため
  - 比べる関数そのものも、架空の Hono アプリと `paths` で、両方向のずれを見つけることを確かめている

## テスト専用のログイン

- Better Auth の `testUtils` のプラグインは、テスト専用の auth（`test/auth/create-test-auth.ts`）にだけ入れる（[backend.md の「ホストの認証」](backend.md#ホストの認証)）
- テスト用のログインの入口は、本番の入口には入れない。実行時の環境変数で閉じておく形でも入れない。本番のバンドルに入口のコードが入っていれば、環境変数の入れ間違いがそのまま、誰でもホストになれる入口になる。本番の入口のファイルから import されない、テスト専用の入口にだけ置く（[ADR 0003](../adr/0003-host-identification-and-host-connection.md) の対応事項）
- E2E は、別の入口のファイル `apps/api/test/e2e-entry.ts` を使う。本番の `app` を import し、`POST /api/e2e/login`（パスは `test/e2e-login-path.ts`）と、[Swagger UI](#swagger-ui-で-http-api-を試す) の経路だけを足す。ログインの入口は、呼ぶたびに新しいホスト（`user`・`account`・許可リストの行）を作り（名前は本文の `name`、なければ ID。本文の `admin` が `true` なら管理者のホスト）、`testUtils` の `getCookies` の結果（`cookies`）と、許可リストに入れた `githubUserId` を返す。`cookies` は Playwright の `context.addCookies` にそのまま渡せる。`githubUserId` は、契約テストが管理者の一覧の中で自分のホストを見分けるのに使う。セッションは本物の `session.create.before` を通る
- `apps/api/vitest.bundle.config.ts`（project `api-bundle`、node、`test/bundle/`）は、本番・E2E・開発の入口（`test/dev-entry.ts`）の3つで `wrangler deploy --dry-run` を動かし、本番のバンドルにログインと Swagger UI のパスがなく、E2E のバンドルには両方、開発のバンドルには Swagger UI だけがあることを確かめる。ある側も見るので、パスの打ち間違いでテストが通ってしまうことはない。開発の入口は `wrangler.jsonc` の env にないので、入口のファイルを `wrangler deploy` に直に渡して作る。バンドルは1つにつき1度だけ作る。Workers の project は `test/bundle/` を外し、`tsconfig.node.json` がそれを型チェックする

## Swagger UI で HTTP API を試す

HTTP API の仕様（`packages/protocol/schema/openapi.json`）は、開発（`vite dev`）か E2E の環境の Swagger UI で見て、そのまま試せる（[ADR 0011](../adr/0011-hono-api-contract.md)）。

- 経路は `/api/docs`（UI）と `/api/docs/openapi.json`（仕様）で、パスは `test/swagger-path.ts` にある。経路を足すのは `test/swagger-routes.ts` の `addSwaggerRoutes` だけで、E2E の入口（`test/e2e-entry.ts`）と開発の入口（`test/dev-entry.ts`）がそれを呼ぶ。`@hono/swagger-ui` は `devDependencies` に入れる。本番のバンドルに入らないことは `api-bundle` が確かめ、両方の入口が同じ経路を返すことは `swagger-routes.test.ts` が確かめる
- 開発の入口は、本番の `app` に Swagger UI だけを足す。E2E 用のログインは足さず、本物の GitHub のログインを使う。`vite dev` のときだけ、`apps/web/api-worker.ts` が `auxiliaryWorkers` の `config.main` をこのファイルに替える（`vite build` と `vite preview` では替えない）。`wrangler.jsonc` に `env.dev` を足さないのは、Worker の名前が `zubakui-api-dev` に変わると、部屋の DO のデータの置き場所（`.wrangler/state/v3/do/<Worker の名前>-RoomDurableObject`）が変わり、開発の部屋が見えなくなるため。名前を `zubakui-api` のまま env を足すと、`--env dev` のデプロイが本番の Worker を Swagger UI 入りの入口で上書きする。D1 のローカルのファイルは binding 名（`DB`）で決まるので、どちらでも変わらない（wrangler 4.160.0・`@cloudflare/vite-plugin` 1.68.0 で 2026-11-14 に確かめた）
- 本番には置かない。Swagger UI は外部の CDN（jsDelivr）のスクリプトを読むので、本番のオリジンに置くと、回答者の secret がある localStorage と同じ場所で、外のスクリプトが動く。実行時のフラグで止める作りにもしない（[テスト専用のログイン](#テスト専用のログイン)と同じ理由）
- 返す仕様は、Go 版と契約テストが読むのと同じ、コミットしたファイル。protocol の `exports` の `./openapi.json` を JSON として import する
- Swagger UI の版は `swagger-routes.ts` の `version` で固定している。Dependabot は上げないので、上げるときは手で直し、`swagger-routes.test.ts` の URL も合わせる
- `/api/*` の応答は Worker が返すので、`_headers` の CSP が付かない。そのため、Swagger UI の CDN とインラインのスクリプトも止められない（`e2e:serve` で 2026-11-13 に確かめた）

開発の環境での開き方（ふだんはこちら）:

1. `vite dev` を動かし、`http://localhost:5173/api/docs` を開く。データは画面で使っている開発のもの（`.wrangler/state`）と同じ

   ```sh
   pnpm --filter @zubatto-quiz/web run dev
   ```

2. ホストだけの API を試すときは、同じブラウザで先に `http://localhost:5173/login` から GitHub でログインしておく。同じオリジンなので、Try it out の送信にもその Cookie が付く。状態を変える経路も、ブラウザが同じオリジンの `Origin` を付けるので、`csrf()` を通る（2026-11-14 に `GET /api/question-sets` で確かめた）

E2E の環境での開き方（GitHub の OAuth App がないときや、空のデータで試したいとき）:

1. `e2e:serve` を動かし、`http://localhost:4173/api/docs` を開く

   ```sh
   pnpm --filter @zubatto-quiz/web run e2e:serve
   ```

2. ホストだけの API を試すときは、開発者ツールのコンソールで次を動かし、テスト用のホストとしてログインする。Swagger UI の Authorize は使えない。ブラウザは、スクリプトから `Cookie` のヘッダーを付けさせないため

   ```js
   const { cookies } = await (await fetch('/api/e2e/login', { method: 'POST' })).json();
   for (const { name, value } of cookies) document.cookie = `${name}=${value}; path=/`;
   ```

3. 各経路の Try it out から送る。状態を変える経路も、ブラウザが同じオリジンの `Origin` を付けるので、`csrf()` を通る

- 上のコードを動かしても 401 のままなら、開発者ツールの Application で `localhost` の Cookie を消してから、もう一度動かす。Cookie はポートで分かれないので、`vite dev`（5173）でログインした HttpOnly の Cookie が残っていると、スクリプトからは同じ名前の Cookie を上書きできない。`e2e:serve` は動かすたびに D1 を消すので、前の回の Cookie も使えない

## 通しの E2E

`e2e/` の Playwright のテストは、次の5つ（使い方の画像を撮るスクリプトは別。[使い方の画像を撮り直す](#使い方の画像を撮り直す)）。CI では `e2e` の job で動き、`ci` と同じく必須のチェックになっている（[branch-protection.md](../runbooks/branch-protection.md#何を決めているか)）。

| spec                       | 確かめること                                                                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `full-game.spec.ts`        | ログイン → 問題セットの編集 → 部屋を作る → 2人が参加 → 3問（①②、1問目は ③ も）→ 最終ランキング                                                                                                             |
| `csp.spec.ts`              | CSP の違反を集める仕組みが、インラインのスクリプトを捕まえられること。使い方のページが、画像を同じオリジンから読み、違反を出さないこと                                                                     |
| `player-reconnect.spec.ts` | リロード、別のタブ（X1）、失敗する `resume`、サーバーの側で切れたとき、名前の重なり、形の悪い部屋の ID                                                                                                     |
| `a11y.spec.ts`             | 参加の画面、ホストの待機画面、回答中とホストの受付中の画面、ホストの ①、入口と使い方のページ（それぞれ 390×844 と 1600×900）で、axe の違反がないこと。違反（コントラストを含む）を見落とさないかも確かめる |
| `host-lobby-fit.spec.ts`   | 投影する待機画面が、だれもいないとき、50人が入ったとき、全員が上限の長さの名前の30人・50人のとき、1920×1080 と 1440×900 でスクロールなしの1画面に収まること（#335）                                        |

### 本番と同じビルドで動かす

- E2E は `vite build` と `vite preview` に向けて動かす。`vite dev` は使わない。CSP を書いた `_headers` は、そちらでしか効かないため
- `apps/web` の `e2e:serve` は、`.wrangler/e2e` を消し、`CLOUDFLARE_ENV=e2e vite build --mode e2e` でビルドし、`db:migrate:e2e` でマイグレーションを当て、`vite preview --mode e2e --port 4173` を動かす。ブラウザでの確かめにも使える

  ```sh
  pnpm --filter @zubatto-quiz/web run e2e:serve
  ```

- `CLOUDFLARE_ENV` はビルドにだけ付ける。preview は平らにした `dist/*/wrangler.json` を読むので、そこで `CLOUDFLARE_ENV` を付けると、env がないという警告が出る
- `--mode e2e` で `persistState` を `.wrangler/e2e` に切り替える。こうして E2E は `vite dev` のデータに触れない。`database_name` を変えても手元の D1 のファイルは分かれず、分けるのはフォルダ
- API の `env.e2e` の D1 は、`database_name` を本番（`zubakui`）と別の `zubakui-e2e` にしている。手元だけで使い、リモートには作らない。binding 名（`DB`）で指すコマンド（`db:migrate:e2e` など、スクリプトはどれもそう書く）に誤って `--remote` を付けても、E2E の名前で探して見つからずに止まり、本番の D1 には届かない。本番の名前（`zubakui`）を直接書いたコマンドは、`--env e2e` を付けても本番の D1 を探すので、これでは防げない（wrangler 4.168.0 の `getDatabaseByNameOrBinding` で 2026-12-04 に確かめた）。`deploy-workflow.test.ts` が、名前が本番と重ならないことを確かめる
- 2つの `wrangler.jsonc` に `env.e2e` がある（開発の入口は env にせず、`apps/web/api-worker.ts` で替える。理由は [Swagger UI で HTTP API を試す](#swagger-ui-で-http-api-を試す)）。API のほうは `main` が `test/e2e-entry.ts` で、名前は `zubakui-api-e2e`。画面のほうの `env.e2e` は、この名前に Service binding でつなぐ。`durable_objects`・`d1_databases`・`secrets`・`services` は env に引き継がれないので、`env.e2e` の中にもう一度書いている。env があると、ふつうの `wrangler deploy` は警告を出すので、本番のデプロイは `--env=""` を付ける
- `apps/api/.dev.vars.e2e` は、テスト用の値でコミットしている（`.gitignore` で戻している）。`CLOUDFLARE_ENV=e2e` のとき、wrangler は `.dev.vars` より先に `.dev.vars.e2e` を読み、Vite のプラグインはその結果を `dist/zubakui_api/.dev.vars` に写す。これがないと、開発者の本物の `.dev.vars` が E2E のビルドに写ってしまう
- `vite build --mode e2e` は、`apps/web/.wrangler/deploy/config.json` を E2E のビルドに書き換える。そのため、画面の Worker を `wrangler deploy` するときは、いつもその前に、あいだに別のビルドを挟まずに `vite build` する。本番のデプロイの workflow は、同じ job の中で、トークンのない step で `build:web` を動かし、そのあとトークンのある step で `deploy:web`（`wrangler deploy` だけ）を動かす（[operations.md の「トークンを wrangler だけに渡す」](operations.md#トークンを-wrangler-だけに渡す)）

### spec の書き方

- 人ごとに `browser.newContext()` を分ける。Cookie と localStorage が別になるので、ホストと回答者、回答者どうしが混ざらない
- 回答者の選択肢のボタンの名前は、番号と文（`1富士山`）になる。`choiceButton` は `^<n>\s*<text>$` で探す
- `collectCspViolations(context)` は、`Content Security Policy` を含むコンソールのエラーを集める
- `player-reconnect.spec.ts` と `a11y.spec.ts` は、`beforeAll` で HTTP API から部屋を1つ作る（`e2e/helpers/room.ts` の `createRoom(context, questionSet)`）。画面から部屋を作る流れは `full-game` が確かめる。`player-reconnect` は、ケースごとに context と回答者の名前を分ける
- 下ごしらえの書き込みは、`e2e/helpers/api.ts` の `postFromScreen(context, path, data)` で送る。`context.request` はブラウザのページではないので Origin を付けず、API の全体の守り（[backend.md](backend.md#http-の守り)）に 403 で断られるため、画面と同じ `E2E_ORIGIN` を付ける。`playwright.config.ts` の `extraHTTPHeaders` で一律に付けると、ページの要求が送る本当の Origin まで上書きし、画面からの書き込みが守りを通ることを確かめられなくなるので使わない
- `host-lobby-fit.spec.ts` は、回答者を `tools/loadtest` の `Bot.join` で入れる。30人と50人は、待機画面の参加者の並べ方が切り替わる両側（`HostLobby` の `LOOSE_MAX_PARTICIPANTS`）。Node の WebSocket は `Origin` を付けられるので、Origin の確かめ（ADR 0006）を本物の回答者と同じく通る。画面の高さは、`document.fonts.ready` のあとに `document.documentElement.scrollHeight` と `innerHeight` を比べる。収まっていれば両者は等しい（`scrollHeight` は画面の高さより小さくならない）
- `e2e/helpers/player.ts` には、`joinRoom`（`full-game` と共有）、`countWebSockets`（`page.on('websocket')`）、`relayPlayerSocket` がある。`relayPlayerSocket` は `page.routeWebSocket` と `connectToServer()` で本物の DO へ中継し、`cut()` でサーバーの側を閉じ、`restore()` でつなぎ直しをまた通す。この関門がないと、最初のつなぎ直しは 250〜500 ms で終わり、「再接続中」が `toBeVisible` に見つかる前に消えてしまう
- ルートの `package.json` は `@zubatto-quiz/protocol` に頼っているので、spec は API の応答を protocol のスキーマで読む。秘密を置く localStorage のキーは、`apps/web` の `tokenKey` を import して使う
- `e2e/**` と `playwright.config.*` は、oxlint ではテストのコードとして扱う（`@playwright/test` が `**/test` の形に当たる）

### アクセシビリティの自動チェック

- `a11y.spec.ts`（#116）は、`e2e/helpers/axe.ts` の `a11yViolations(page)` が `[]` になることを、上の画面ごとに確かめる。`@axe-core/playwright` で `wcag2a`・`wcag2aa` を見て、違反を `{ id, help, targets }` に絞って返す。2つ目のテストで、名前のないボタンを捕まえられることも確かめる
- `color-contrast` も見る（#135）。axe は色を読めないとき、違反ではなく「要確認」（`incomplete`）に入れるので、色を読めないままでは `[]` が空振りで通る。3つ目のテストで、styles.css と同じ `oklch()` で書いた薄い文字を捕まえられることを確かめる。違反が出たら、まず `apps/web/test/contrast.test.ts` の表に足りない組がないかを見る
- axe は `page.evaluate` で入れる。CSP はこれを止めないので、`bypassCSP` は使わない。ただしこの spec では CSP の違反を集めないので、`csp.spec` の context とは分けたままにする
- ホストの context は、`beforeAll` で作って `afterAll` まで開いておく。`/api/e2e/login` は呼ぶたびに新しいホストを作るので、新しいホストはその部屋の持ち主ではなく、4404 で断られる
- ルートの tsconfig には DOM の型がないので、ブラウザの側で動く式は文字列として `page.evaluate` に渡す

## 使い方の画像を撮り直す

使い方のページ（[frontend.md の「使い方のページ」](frontend.md#使い方のページ)）の画像は、次で撮り直す。ページに写る画面（入口、問題セットの編集と一覧、ホストの待機と進行、回答者の参加・待機・回答・結果）を変えたら、同じ変更で撮り直し、画像の差分を見てからコミットする。

```sh
pnpm run guide:shots
```

- `e2e/guide-screenshots/playwright.config.ts` は、ルートの `playwright.config.ts` を広げ、`testMatch` を `capture.ts` だけにする。`webServer` が `e2e:serve` をビルドして立ち上げる。ファイル名を `*.spec.ts` にしないので、CI の E2E には入らない
- `capture.ts` は、ホスト1人と回答者3人で4問遊び、要所で `apps/web/src/features/guide/images/` に撮る。撮る前に、画面の大きさが手順の `device` と同じかを確かめる
- 第1問は2択にし、編集画面の画像（1280×800）に名前から制限時間までを収める。遊ぶ画面は、選択肢の4色が並ぶ第2問で撮る。最後の2問は回答者の順位を伏せる（F15）ので、撮る問題はそこに入れない
- 写る名前・問題は `capture.ts` に書いた仮のもの。部屋の ID と QR は e2e の手元の部屋のもので、本番では開けない。ID は撮るたびに変わるので、画面を変えていなくてもホストの画像は書き換わる。画面を変えていないなら、撮り直した画像はコミットしない
- 一覧の画像には、問題セットを作ったときの toast を写す。toast は `__root` にあるので部屋の画面まで残り、早く撮れると待機の画像にも写って、撮るたびに画像が変わる。待機の画像は、「通知」の領域が空になってから撮る（toast は6秒以上出る）
- ホストは `loginAsHost(context, { name: 'ホスト' })` でログインする。`/api/e2e/login` は本文の `name` をホストの名前にし、渡さなければ ID を名前にする。名前は管理画面の右上に写る
- 撮った画像の大きさと、手順とのそろいは、`apps/web/test/guide-images.test.ts` が `make check` で確かめる

## O2 のリハーサル用のボット

使い方、秘密の扱い、引数は [tools/loadtest/README.md](../../tools/loadtest/README.md) にある。ここには、README に書いていない作りの理由を書く。

- Node の型の取り除き（type stripping）で `node src/run.ts` として動く。頼るのは protocol と zod だけ
- Node 24 の組み込みの `WebSocket`（undici）は `{ headers }` を受け取る。そのため `ws` のパッケージなしで、ボットが `Origin` を、ホスト役が `Cookie` も付けられる（2026-10-17 に確かめた）
- `plannedMetrics` は、走らせる前に予定の件数を決めておく。途中で部屋が死んでも、その部屋は表から消えずに、件数が足りない「満たしていない」の行になる
- 本番の環境でのリハーサル（2026-10-20）は [o2-rehearsal.md](../rehearsal/o2-rehearsal.md) に残している。どの行も満たし（いちばん遅くて 82 ms）、1回の本番は無料枠の1日の上限のどれも1%に届かない
- `wrangler tail` は混むと間引く。リハーサルでも `/ws/play` は 270 本のうち 170 本しか残らなかった。件数はダッシュボードで見る
- デプロイで接続が切れるかは、[o2-rehearsal.md の「わかったこと」](../rehearsal/o2-rehearsal.md#わかったこと)にある。中身が同じ API のデプロイでは切れなかったが、中身が変わるデプロイは確かめていないので、本番の最中に API をデプロイしない決まりは残す。接続をわざと切るときは `page.routeWebSocket` を使う。Playwright の `setOffline` も、開発者ツールの Offline も、開いている WebSocket を切らない

## 契約テスト

使い方は [tools/contract/README.md](../../tools/contract/README.md) にある。ここには、README に書いていない作りの理由を書く。

- 調べる正は、protocol が書き出した `ws.schema.json` と `openapi.json` だけ。protocol の TypeScript は import せず、zod とは別の検証器（ajv 8 の `Ajv2020`）で読む。Go 版は zod を通らないので、書き出したファイルのほうを正として確かめる（ADR 0008）
- `openapi.json` は丸ごと `addSchema` して、中の `$ref` を ajv に解かせる。`openapi`・`paths` などの最上位のキーは JSON Schema にないので、`addVocabulary` で知らせないと strict モードで止まる。401 などの応答の `$ref`（`#/components/responses/…`）は OpenAPI のもので ajv は解かないので、部品が1段たどる（2026-11-03 に ajv 8.20.0 で確かめた）
- `format` を確かめるために ajv-formats を足している。ajv だけでは `unknown format "uuid"` で止まる。止まらないように `validateFormats: false` にすると、`pattern` のない `joinUrl` の uri が素通りになる
- 204 の本文は調べない。Fetch の `Response` は 204 に本文を持たせられず、`fetch` も捨てるので、テストで作ることも、受け取ることもできない
- シナリオのログイン（`POST /api/e2e/login`）は openapi.json に書かない。本番にない経路を仕様に書くと、Go 版も本番の入口に足してよいと読めてしまうため。経路の文字列は apps/api から import せず `src/client.ts` に書き、契約テストのパッケージを TS のサーバーから切り離しておく
- シナリオは本番に近いビルド（`e2e:serve`）に向けて走らせる。`vite dev` では `_headers` が効かず、本番と違う応答になりうる（[通しの E2E](#通しの-e2e) と同じ理由）
