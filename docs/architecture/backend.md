# バックエンドの仕組み

`apps/api`（Hono の Worker と部屋の Durable Object）と、それが使う `packages/protocol`・`packages/scoring` が、どう動き、どこに何があるかをまとめる。決めた理由の大もとは ADR にあり、ここには ADR に書いていない約束と、コードのどこで守っているかを書く。

コードを書くときに守る約束は、[CLAUDE.md](../../CLAUDE.md) に1行ずつ残している。この文書はその説明で、見出しを変えるときは CLAUDE.md のリンクも直す。要件の ID（`S1` など）は[要件定義書](../requirements/zubatto-quiz.md)で引く。

## 全体の形

- すべて TypeScript で Cloudflare の無料プランの上に作り（[ADR 0001](../adr/0001-backend-runtime-and-realtime-transport.md)）、本番はこのまま続ける。Go 版は本番と別の練習用の環境として Cloud Run（Terraform）で作り、接続先を切り替えて契約テストで確かめる（[ADR 0008](../adr/0008-go-migration-hosting.md)）。そのため、画面が頼るものにバックエンドの基盤の事情を持ち込まない。とくに **WebSocket の JSON メッセージの仕様は基盤に依存させず、画面とバックエンドで同じものを使う**。こうしておけば、接続先を Go 版に替えても画面に手を入れずに済む
- Hono の Worker が1つと、**部屋ごとに1つの Durable Object（DO）** で動かす。DO は WebSocket Hibernation API と DO の SQLite を使い、部屋の状態・得点・回答の唯一の正本になる。ポーリングや SSE は使わない
- Worker は2つに分ける（[ADR 0006](../adr/0006-spa-and-api-worker-layout.md)）。`apps/web` は SPA を静的アセットとして配り、`/api/*` を Service binding で `apps/api`（Hono・DO・Better Auth）へ転送する。ブラウザからは1つのオリジンに見えるので、CORS も `crossSubDomainCookies` も使わない。API と WebSocket のパスは、すべて `/api/` の下に置く
- `@/*` は `apps/api/src/*` を指す（ADR 0007）。`tsconfig.json` の `paths` に書き、vitest は `resolve.tsconfigPaths: true` で、wrangler（esbuild）は設定なしでそれを読む。`vite dev` と E2E では `apps/web` の Vite が API の Worker（`test/dev-entry.ts`、`test/e2e-entry.ts`）も作るが、これも import する側に近い tsconfig を読むので、API の `@/` は API の `src/` を指す。`../` を使わないきまりは [frontend.md](frontend.md#全体の形) と同じ
- `GET /api/health` は `{ ok: true }` を返すだけの、生きているかの確かめ
- `apps/api` は `workers_dev: false` と `preview_urls: false` にしている。本番の最中は `apps/api` をデプロイしない。部屋の WebSocket が切れるため

## HTTP の守り

API の全体にかける守りは、`http/guards.ts` の `apiGuards` の1か所に置く（[ADR 0017](../adr/0017-throttle-in-api-worker.md) の H1）。`index.ts` で、どのルートよりも先に `app.use(...apiGuards)` で登録する。ルートごとに書くと、ルートを足したときの付け忘れが黙って通るためである。3つの middleware を、次の順に通す。

| 順  | middleware                | すること                                                                                                                                                                                                                      |
| --- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `responseHeaders`         | `await next()` のあとで、全応答に `X-Content-Type-Options: nosniff` と `Cache-Control: no-store` を付ける。いちばん外なので、下の 403・413 とない経路の 404 にも付く。WebSocket の握手の 101 は DO が作った応答なので触らない |
| 2   | `requireSameOriginWrites` | GET・HEAD でない要求は、`Origin` が `new URL(c.req.url).origin` と同じでなければ、テキストの 403 で断る。`Origin` がない要求も断る                                                                                            |
| 3   | `limitBody`               | 本文を `maxBodyBytes(path)` までにし、超えたら Hono の `bodyLimit` のテキストの 413 で断る。`/api/question-sets` の下は 256 KiB、ほかは 4 KiB                                                                                 |

- Origin の確認は、本文の形を問わない。Hono の `csrf()` はフォームの形の本文（と Content-Type のない要求）しか見ないので、JSON の書き込みはここが守る（所見 A13）。前は、SameSite=Lax と、CORS を返さないので preflight で止まることに頼っていた
- `/api/auth/*` にもかける。非 GET はどれも画面から送る（ログインの開始とログアウト）ので、Better Auth 自身の確認と二重になるが、Better Auth が確かめる条件に頼らずに済む。GitHub からの callback は GET なので当たらない
- WebSocket の入口は GET なので、ここでは Origin を見ない。`routes/ws.ts` の `requireSameOrigin` が、同じ `isSameOrigin` で確かめる
- 本文の上限は、zod も Better Auth も本文を丸ごと読んでから検査するので、その前に止めるためにある。Better Auth の `scopes` は `z.array(z.string())` と長さの上限がなく、zod は不正な要素の数だけ誤りを作るので（4.6.7 でも同じ。2026-11-07 に確かめた）、ログインの前でも大きな本文で CPU とメモリを使わせられる。問題セットの正当な最大は約140 KB。`Content-Length` のない本文も、読みながら数えて止める。gzip の本文は展開しないので、数えるのは届いたバイト数
- 403 と 413 の本文は、`csrf()` と同じテキストにする。JSON の 403 `forbidden` は「管理者でない」の意味に取っておく（[ADR 0014](../adr/0014-keep-api-contract-with-admin-routes.md)）。正しい画面の操作では起きないので、画面は状態コードで見分ける
- Go 版（[ADR 0008](../adr/0008-go-migration-hosting.md)）にも同じ守りを求めるので、`openapi.json` の非 GET の操作に 403 と 413（`PayloadTooLarge`）と、本文の上限の `x-body-limit-bytes` を書き、ヘッダーは `info.description` に書く。`maxBodyBytes` と `x-body-limit-bytes` の一致は `test/route-guards.test.ts` が、Go 版を含むサーバーが同じ守りを持つことは契約テストの `security.contract.test.ts` が確かめる
- `test/route-guards.test.ts` は `app.routes` の非 GET の操作をすべてたどり、よそのオリジンと `Origin` のない要求が 403、上限を1バイト超える本文が 413、同じオリジンの小さな本文が守りを通ることと、`apiGuards` が最初の3つの `ALL /api/*` として登録されていることを確かめる。境目の値と応答のヘッダーは `src/http/guards.test.ts` が確かめる
- 非 GET の `Origin` を求めるので、curl などで手で書き込みを試すときは `Origin` を付ける。テストも、ログインしていないことを確かめる要求に `Origin` を付ける
- 静的ファイル（画面）のヘッダーは `apps/web/public/_headers` が付ける（[frontend.md](frontend.md#静的ファイルのヘッダー)）。`_headers` は Worker の応答に効かないので、API の応答のヘッダーはここで付ける

## 要求の絞り込み

DO を呼ぶ前と D1 に書く前に、短い時間に多すぎる要求を API の Worker で断る（[ADR 0017](../adr/0017-throttle-in-api-worker.md) の G1・K1）。数えるのは Workers の Rate Limiting binding で、`http/throttle.ts` が3つの middleware を持つ。上限の値は `wrangler.jsonc` の `ratelimits` にだけ書く（コードには書かない）。

| middleware            | 置き場所                                                                                                 | 鍵                | 上限（60秒） | 断ったら                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------- | ----------------- | ------------ | ---------------------------------------------- |
| `throttleConnections` | `routes/ws.ts` の `requireSameOrigin`・`requireUpgrade` のあと、`requireRoom` の前                       | `connect:<IP>`    | 600          | `refuseConnection('connection_limit')` で 4503 |
| `throttleLogin`       | `index.ts` の `app.use('/auth/sign-in/*')`。`apiGuards` のあと、Better Auth の手前                       | `login:<IP>`      | 20           | JSON の 429 `too_many_requests`                |
| `throttleHostWrites`  | `question-sets`・`rooms`・`admin-hosts` の `.use()` の最後（`requireHost` のあと）。GET・HEAD は数えない | `write:<user.id>` | 30           | JSON の 429 `too_many_requests`                |

- IP は `cf-connecting-ip` だけを読む。ブラウザが自分で付けると Cloudflare の入口が断るので偽れないが、`x-forwarded-for` は偽の値がそのまま届く（#342）。無い要求（テストと、`vite dev`）は `unknown` の1つの鍵でまとめて数え、絞り込みを外さない。`e2e:serve` では miniflare が `127.0.0.1` を付ける
- 部屋への接続は、Cookie を読む前、DO の stub を作る前に数える。断った接続は DO に届かないので、DO の要求も alarm の書き込みも使わない。HTTP の 429 で断るとブラウザには 1006 にしか見えないので、受け入れてから閉じる（[WebSocket の入口](#websocket-の入口)）。`connection_limit` は部屋の本数の上限と同じ code で、端末は一時的な断りとしてつなぎ直す
- 部屋への接続の 600 は、1つの会場の NAT から5部屋の回答者とホストが入り、全員が1回つなぎ直しても通る値。`tools/docs-check/test/ratelimits.test.ts` が、これと `env.e2e` の値が本番と同じことを確かめる
- ホストの書き込みは IP より狭いホストごとに数え、同じ会場のほかのホストを巻き込まない。断る要求も `requireHost` で D1 を数行読むが、書く前に止まる。`.use()` の最後に足したので、`.use(csrf(), requireHost)` と `requireAdmin` の順は変わらない
- 本番の数は拠点ごとの概算で、上限よりかなり多く通る（#342）。上限は「桁を抑える値」で、ちょうどの回数はあてにしない。抑えるのは枠が尽きる速さで、1日の枠そのものと Workers のリクエストの枠は守れない（[脅威モデル](../security/threat-model.md#workers-free-の1日10万リクエストの枠)）。気付いたときの手順は [event-abuse.md](../runbooks/event-abuse.md)
- 鍵（IP と user.id）はログに出さない
- `RateLimiter`（`limit({ key })`）は binding の `RateLimit` に合う形で、middleware は要求のたびに `c.env` から読む。binding が無料プランで使えなくなったら、isolate の中で数える部品を同じ形で作って差し替える（今は作らない）
- 429 の JSON は `httpErrorSchema` の `too_many_requests` で、`openapi.json` の非 GET の操作に `TooManyRequests` として書く（Go 版との約束。上限の値は約束に含めない）。画面は `describeApiError` で `unavailable`（やり直せば通る）に分ける

テストは次のように分ける（[testing.md](testing.md#workers-のテスト)）。

- `src/http/throttle.test.ts`: 偽の limiter（`test/fake-limiter.ts` の `fakeLimiter`）を `fetchWithBindings` で env に差し替え、ちょうどの回数で断ること、DO の stub を作る前に断ること、鍵の形、数えない要求を確かめる。1つの IP から5部屋 × 50名が入っても断られないことは、本物の binding で確かめる（通ることは、窓の境目をまたいでも揺れない）
- `test/throttle-routes.test.ts`: `app.routes` の `/api/auth/*` を除く非 GET の操作がすべて 429 を返し、`/ws/` の入口がすべて 4503 で閉じることを確かめる。ルートを足しても付け忘れない
- vitest-plugin の binding は miniflare が時計に合わせた窓で厳密に数える（1.10.2 で、同じ鍵の22回のうちちょうど20回が通った。2026-12-06 に確かめた）。テストは同じ3人のホストで1分に何十回も書き込むので、`vitest.config.ts` で `WRITE_LIMITER` の上限だけを上げる。部屋への接続とログインの開始は `wrangler.jsonc` の値のまま動く

## 問題セットと部屋を作る

- 問題セットは D1 に置き、`owner_id` で持ち主ごとに分ける（[ADR 0002](../adr/0002-question-set-storage-and-room-handoff.md)）。D1 を読み書きする層は、どれも `owner_id` を必須の引数に取る
- 部屋を作るときに問題セット全体を D1 から1回だけ読み、1つのトランザクションで部屋の DO の SQLite へ書く。遊んでいる間、部屋は D1 を二度と読まない。正解は締切まで DO の外に出さない（S2）
- `apps/api/src/routes/question-sets.ts` の HTTP API は、リポジトリが返す `undefined`/`false` を 404 にするだけにしている。そのため、ほかのホストの問題セットも、ない問題セットと同じに見える。エラーは protocol の `httpErrorSchema` の `{ error: code }` で返す。共通の `jsonBody`（スキーマに合わなければ 400）と `notFound` は `routes/common.ts` にある
- 1人のホストが持てる問題セットは、protocol の `MAX_QUESTION_SETS_PER_HOST`（50）個まで（所見 A6）。1つは最大でおよそ 256 KiB（本文の上限）なので、1人で D1 の 500 MB を埋められない。`createQuestionSet` は、セットと問題を入れる `db.batch` の最後に「いま入れたセットで上限を超えたら、そのセットを消す」文（`RETURNING id`）を置く。問題は外部キーの `ON DELETE cascade` で一緒に消える。D1 は batch を順に1つずつ1つのトランザクションで流すので、数えるのと作るのの間に同じホストの別の要求は入らない。数えてから INSERT する2つの文に分けると、同時の要求がどちらも「まだ空いている」と数えて上限を超える。drizzle の `insert().select()`（`INSERT … SELECT … WHERE count < 上限`）は全列を選ぶ必要があり、D1 の batch は生の SQL（`db.run`）を受け付けないので、この形にした。上限でも batch は成功し、最後の文が行を返したら `null` にする。断ったかを batch の外で数え直して決めると、その間に別のタブで消されたときに、上限で断ったのを別の失敗と取り違える（#447 のレビュー）。ルートは `null` を 409 `limit_reached` にする。画面は `describeApiError` の `limitReached` で、ほかの 409 と文を分ける。更新（PUT）は数を増やさないので、上限でも断らない
- `getQuestionSet` は各問題の D1 の `id` も返し、部屋はそれを `questionId` として持つ。`GET /api/question-sets/:id` は、`QuestionSetDetail` に合わせてそれを取り除いて返す
- 選択肢のコメント（F20）は、問題の `choiceComments` に `choices` と同じ並びの配列で持つ（省ける）。選択肢を `{ text, comment }` の形にしないのは、受付開始のメッセージ・D1 の CHECK・Go 版の契約を変えずに足すため。長さは名前と同じく、前後の空白を除いてからコードポイントで数え（`.max()` は UTF-16 で数えるので使わない）、改行などの制御文字は拒む。全部が空文字のコメントは、`insertQuestions` が省いたときと同じ NULL にそろえ、`getQuestionSet` は NULL の欄を省いて返す。列を足すときは、`getQuestionSet` の `columns` と `insertQuestions` の両方に足す。片方だけだと、その列は黙って消える
- `POST /api/rooms`（`routes/rooms.ts`）は、`getQuestionSet` で問題セットを読み、`newUniqueId()` で DO を作り（S3。`idFromName` は使わない）、`initialize` の RPC を呼ぶ。この RPC は2回目の呼び出しを断り、部屋の行と問題を1つの `transactionSync` で書く。応答は `roomId`（`id.toString()` の16進64文字）と `joinUrl`（`BETTER_AUTH_URL` + `/r/:roomId`）を返す
- 作った部屋は、`initialize` が済んだあとに D1 の `rooms` に持ち主の行として入れる（`rooms/repository.ts` の `addRoom`、[ADR 0018](../adr/0018-list-open-rooms-in-d1.md)）。順が逆だと、`initialize` が失敗したときに、一覧が初期化されていない ID へ RPC を送り、空の DO を作ってしまう。行が持つのは部屋の ID・`owner_id`・作った時刻だけで、題名・段階・参加者・終わったかは写さない（部屋の正本は DO）
- `GET /api/rooms` は、自分の行を作った新しい順に `MAX_ROOMS_PER_HOST`（20）行まで読み、行ごとに部屋の DO の `summary(ownerId)` を `Promise.allSettled` で並べて呼ぶ。`summary` は、部屋が無い・持ち主が違う・終えた部屋で `null` を返し（D1 で絞ったうえで、DO でも持ち主を確かめる。S1）、ほかは `hostReady` と同じ部屋の要約と参加者の数を返す。`null` の行は、その場で `owner_id` 付きで D1 から消す（`deleteRooms`）。RPC が失敗した行は、消さずにその回だけ省く。行ごとに DO の要求を1回使うので、上限を設ける前に作った行が多く残っていても20行で止める（ADR 0017 の枠）。処理は `rooms/open-rooms.ts` にあり、部屋を作るときの片づけ（下）と同じ `askRooms` を使う
- 1人のホストが同時に持てる（終えていない）部屋は、protocol の `MAX_ROOMS_PER_HOST`（20）部屋まで（所見 A6、[ADR 0018](../adr/0018-list-open-rooms-in-d1.md)）。一覧が尋ねる行の数と同じ値にし、断られたホストが、終える部屋を必ず一覧で見つけられるようにする。守りは2段に分ける
  - `initialize` の前に `isRoomLimitReached` で行を数え、上限なら DO を作らずに 409 `limit_reached` を返す。先に確かめないと、断るたびに DO が1つできる。終えた部屋の行は一覧を開くまで残っているので、上限のときだけ `sweepEndedRooms` で片づけてから数え直す。片づけは、一覧と違って20行で止めず、古い行も見る。上限を設ける前に作った行が残っていると、空きがあるのに断ってしまうため。尋ねられなかった部屋は、開いているものとして数える
  - `initialize` のあと、`addRoom` が行を入れる `db.batch` の最後の文で数え、超えていればいま入れた行を消して `false` を返す（問題セットの `createQuestionSet` と同じ形）。上の確かめだけでは、同時の要求がどれも「まだ空いている」と数えて通る。ここでの数にも終えた部屋の行が入るので、`false` なら `sweepEndedRooms` で片づけてから、もう一度だけ入れる。それでも断ったら、できた部屋を DO の `discard(ownerId)` ですぐに消す（中身は[寿命](#部屋の寿命と片づけ)の `purgeRoom`）。D1 に行が無いので、あとから一覧では見つけられない
  - 行を先に入れて枠を取る形にはしない。`initialize` の前に一覧が読まれると、`summary` が `null` を返して行が消え、数えられない部屋ができる
- cookie で認証して状態を変えるルートは `.use(csrf(), requireHost)` を使う。`csrf()` を先に置くのは、セッションを読む前に断るため。`csrf()` は `Content-Type` のないリクエスト（本文のない `DELETE`）を `text/plain` として扱うので、テストではブラウザと同じく `Origin` と `Sec-Fetch-Site: same-origin` を送る。`csrf()` が見るのはフォームの形の本文だけで、JSON の書き込みの Origin は、その前の全体の守りが確かめる（[HTTP の守り](#http-の守り)）

## ホストの認証

- Better Auth の GitHub ログインを使う（[ADR 0003](../adr/0003-host-identification-and-host-connection.md)）。`owner_id` は Better Auth の `user.id`
- GitHub のユーザー ID の許可リストは、新規登録のときに `user.validateUserInfo` で、行を書く前に確かめる。D1 にはトランザクションがないので、`account.create.before` で断ると `user` の行が残ってしまう。セッションを作るたびに、`databaseHooks.session.create.before` でもう一度確かめる
- ホストの個人情報は D1 に持たない（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)、S5）。何をどう保存するかは `auth/host-data-policy.ts` の1か所に置き、ログインの設定と hook も、既にある行の書き換え（`scripts/scrub-host-data.ts`）もそこから値を引く

  | 表        | 保存するもの                                                                 | 保存しないもの                                                                            |
  | --------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
  | `user`    | `name` は GitHub の login。`email` は `<GitHub の ID>@users.zubakui.invalid` | 本名、本物の email、アバター（`image` は null、`email_verified` は false）                |
  | `account` | `account_id`（GitHub の ID）                                                 | GitHub のトークンと scope（`access_token`・`refresh_token`・`id_token`・`scope` は null） |
  | `session` | `token`、有効期限                                                            | ログインしたときの IP と User-Agent（どちらも null）                                      |
  - github の provider の `mapProfileToUser` が、本名・email・アバターの代わりに `hostUserFromGithub` の値を入れる。Better Auth は既定の値の上に重ねるので、4つの項目を全部書く。`emailVerified: false` は、email の一致による別のアカウントとの暗黙の連携も止める
  - `disableDefaultScope: true` で GitHub に scope を求めない。`/user/emails` は scope が無いと失敗するが、Better Auth はその応答を捨て、ログインは通る
  - `databaseHooks.account` は、`create.before`（1回目のログイン）と `update.before`（2回目から）の両方でトークンと scope を空にする。`update.before` に渡る値には `scope` が無いが、空にした値を重ねるので、前に入った scope も消える。`encryptOAuthTokens` は、空にできなかったときに平文で残さないための守りとして残す
  - `advanced.ipAddress.disableIpTracking` で、Better Auth は要求から IP を読まない。`session.create.before` は、許可リストを確かめたあと、IP と User-Agent を空にした値を返す
  - Better Auth は hook の返す値を保存の値に重ねるだけなので、版を上げて効かなくなっても、型やビルドでは気付けない。`create-auth.test.ts` が、実際にログインして1回目と2回目の行を確かめ、CI で止める（ADR 0016）
  - 規則が入る前に保存された行は、`apps/api/scripts/scrub-host-data.ts` が同じ定数から作った SQL を、`host-data:check`・`host-data:scrub` で `wrangler d1 execute` に渡して1回そろえる（[host-data.md](../runbooks/host-data.md)）。D1 には bind の無い1本の SQL で渡るので、値はコードの定数だけを文字列にし、D1 の中身や引数は入れない。確かめの SELECT と UPDATE は同じ「規則と違う」の条件から作り、UPDATE はその行だけを書き換えるので、2回目は1行も変えない。`user.name` は、login が D1 に無く SQL で作り直せないので、手順書で1人ずつ直す。`scrub-host-data.test.ts` は、古い形の行を書き換えると `create-auth.test.ts` と同じ確かめ（`test/auth/github-login.ts` の `expectStoredByPolicy`）を通り、そのあとも同じ `user` でログインできることを確かめる

- `requireHost` は、セッションを読んだあと、要求のたびに `isAllowedSession` で許可リストを確かめ直す（[ADR 0013](../adr/0013-host-admin-role.md)）。許可リストに行があり、セッションの `created_at` がその行の `created_at` 以後なら通し、そうでなければセッションがないときと同じ 401 にする。画面から外しても、コマンドで行だけを外しても、次の要求から通らない。行があるかだけを見ると、行だけを外して足し直したときに外す前のセッションがまた通るので、時刻も比べる。そのため、`host_allowlist.created_at` は足した時刻のまま書き換えない。ホスト用の WebSocket は、つなぐときにだけ `requireHost` を通る。開いたままの接続は、画面から外したときに部屋の DO が閉じる（下の「外したホストの接続」）
- 管理者の印は `host_allowlist.is_admin` に持つ（[ADR 0013](../adr/0013-host-admin-role.md)）。許可リストの行にあるので、管理者は必ずホストになる。印はコマンドでだけ付け外しする（[host-allowlist.md](../runbooks/host-allowlist.md#管理者)）。`auth/allowlist.ts` の `isAllowedUser`・`isAllowedSession`・`isAdminUser` は、同じ `account` と `host_allowlist` の join（`provider_id = 'github'` で絞る）を使い、`isAllowedSession` は時刻の、`isAdminUser` は `is_admin` の条件を足すだけにしている
- 管理者だけの経路は `.use(csrf(), requireHost, requireAdmin)` を使う。`auth/require-admin.ts` の `requireAdmin` は、`requireHost` が決めた `ownerId` で、要求のたびに `isAdminUser` を D1 に問い合わせる。キャッシュしないので、印を外せば同じセッションでも次の要求から断る。管理者でないホストには 403 `{ "error": "forbidden" }` を返す。経路は `GET /api/me` と画面から分かるので、S1 の 404 では隠さない
- `/api/admin/hosts`（`routes/admin-hosts.ts`）で、管理者がホストの一覧・追加・外すを行う。D1 には `hosts/repository.ts` だけを通して触る
  - 一覧: `listHosts` が、要求したホストの `ownerId` の GitHub の `account` を許可リストに LEFT JOIN し、結べた行に `isYou: true` を付ける（#383）。結び方は `isAdminUser` と同じ（`account_id = github_user_id`、`provider_id = 'github'`）で、クエリは1本のまま。画面の持つ値（名前やメモ）では自分の行を確かに見分けられないので、比べるのはサーバーにする。`isYou` は一覧の行（protocol の `HostListItem`）にだけあり、追加の応答（`Host`）には無い。足す相手が自分になることは無い（自分はもう許可リストにいて 409）ため。`/api/me` に自分の GitHub ID を足す案は、全ホストに要らない値を返すので取らなかった
  - 追加: 本文の `login` を protocol の `githubLoginSchema`（英数字とハイフン、1〜39文字）で確かめ、`github/lookup-user.ts` の `lookupGithubUser` で数値の ID に変える。これが Worker から外へ `fetch` する唯一の経路で、送り先は `https://api.github.com/users/` に固定し、名前は形を確かめ直してから `encodeURIComponent` で入れる。未認証で呼び、`User-Agent` を付け、`AbortSignal.timeout` で5秒に区切る。リダイレクトには `redirect: 'manual'` で従わない（所見 A12）。Workers の `fetch` は `'error'` を受け付けず TypeError を投げる（workerd 1.20261117.1 で 2026-12-01 に確かめた）。404 と `type` が `User` でない応答は 404 `not_found`、3xx・403・429・5xx・時間切れ・形の違う応答は 502 `github_unavailable` にする。許可リストへは `onConflictDoNothing().returning()` で入れ、返った行がなければ 409 `already_exists`。GitHub が返した名前は `note` にメモとして入れるだけで、照らすのは数値の ID
  - 外す: 経路の `githubUserId` が数字だけでなければ、D1 に問い合わせずに 404 `not_found` を返す（所見 A11、`openapi.json` の `pattern`）。許可リストの ID は GitHub の数値の ID だけなので、テスト用のログイン（`test/e2e-entry.ts`）も数字だけの ID を作る。そのうえで `removeHost` が、その人の `user` の行と許可リストの行を、どちらも `is_admin = false` を条件にした `db.batch`（1つのトランザクション）で消す（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)）。`user` を消すと、外部キーの `ON DELETE cascade`（`0000_init.sql`）で `account`・`session`・`question_sets`・`questions` と `rooms`（`0002_rooms.sql`）も消える。D1 は外部キーを常に守らせるので、セッションを消す文は置かない。`user` の文は、GitHub の ID から `account` と許可リストの行を join して引くので、許可リストの行を消す文より前に置く。一度もログインしていないホストは `user` の行が無く、許可リストの行だけが消える。先に確かめずに消し、消えた行がなかったときだけ行を読んで、管理者なら 409 `admin_host`、なければ 404 にする。確かめてから消すまでの間に管理者の印が付いても消さない。元に戻せず、部屋の DO に写した問題セットには cascade が届かない
  - 外したホストの接続（所見 Z5、#359）: 外したあと、その人の部屋の DO ごとに RPC `closeHostConnections(ownerId)` を呼び、開いたままの進行の接続を閉じる。部屋の DO は、ホストかどうかを接続を開くときにしか確かめない（P1）ので、D1 から消すだけでは `endRoom` などを使い続けられる
    - 呼ぶ部屋は、`removeHost` の `db.batch` の先頭の SELECT が `rooms` から読む。同じ batch の `user` の DELETE の cascade で行が消えるため、消える前に読む。batch の外で先に読むと、読んだあとに作られた部屋を見落とす
    - DO を呼ぶのは batch が成功したあと。先に閉じると、外し終わるまでの間につなぎ直せる。管理者のタブが閉じても最後まで呼ぶよう、`waitUntil` にも渡す
    - DO は、持ち主を確かめてから（S1）、アタッチメントの役割が `host` の接続だけを 4404 `room_not_found` で閉じる。持ち主でないホストに返すものと同じ code で、画面はつなぎ直さない。code を付けずに切ると、画面がつなぎ直し、`requireHost` の 401 が 1006 に見えて止まらない
    - 外されたホストがその接続でまだ1通も送っていない（待機画面のまま）と、画面が閉じたことに気付くのが遅れる。DO の側ではすぐに閉じ、届いた操作も捨てるので、遅れるのは表示だけ。workerd の不具合（[workerd#7566](https://github.com/cloudflare/workerd/issues/7566)、2026-12-25 の時点で未修正）で、データを1通も受け取っていない休止できる接続は、DO が休止するまで TCP が切れない。`e2e:serve`（`vite preview`）で 2026-12-25 に測ると、操作したあとのホストには33ミリ秒、待機画面のままのホストには約10秒、回答者もいる部屋では約20秒で届いた（回答者の接続の alarm で DO が起き、休止が延びる）。Issue の報告では、Chromium に直接つなぐと約2秒で閉じる。本番では測っていない。Workers のテストは TCP を通らないので、この遅れは出ない
    - `requireHost` を通った直後の接続が、外す処理とすれ違って後から届くことがある。DO は断る期限をメモリに覚え（`#refuseHostUntil`）、閉じてから1分（`REFUSE_REMOVED_HOST_MS`）の間は、ホスト用の接続も 4404 で断る。そのあとは、`requireHost` が D1 を見て断る。期限が無いと、回答者の出入りで DO が休止しない間は、D1 を Time Travel で戻したホストまで断り続ける。すれ違いはふつう一瞬で、DO が休止するのは10秒なにも届かないとき（2026-12-25 に Cloudflare の文書で確かめた）なので、SQLite には書かない。その一瞬に DO が再起動したときだけは、断れない
    - 回答者の接続は切らず、部屋も終わらせない。誤って外したときに、D1 を Time Travel で戻せば、部屋が終わっていないうちは、同じ部屋に戻って続けられるようにするため。戻さなければ進められる人はいないので、回答者は待ったままになり、部屋は[寿命](#部屋の寿命と片づけ)で終わり、片づく
    - 届かなかった RPC は、Workers のランタイムが既定で4回まで送り直す（2026-12-25 に Cloudflare の文書で確かめた）ので、自分では送り直さない。それでも失敗したら、外すことは済んでいるので 204 のまま返し、`host_connections_not_closed` と部屋の数だけをログに残す（[logs.md](../runbooks/logs.md#ログに残るもの残らないもの)）
    - コマンドで許可リストの行だけを消したとき（締め出し）は、DO を呼ばないので切れない（[incident.md](../runbooks/incident.md#1人のホストを締め出す)）
  - 名前も ID もログに出さない
- `GET /api/me`（`routes/me.ts`）は `requireHost` だけを通り、`{ isAdmin }` を返す。画面が管理者向けのリンクを出すかを決めるためのもので、守りの本体は `requireAdmin`。状態を変えないので `csrf()` は置かない
- `apps/api/src/auth` の `createAuthOptions(env)` を、本番の `createAuth` と、テスト専用の `test/auth/create-test-auth.ts` で共有する。テスト用のほうは `testUtils` を足すだけ。oxlint は、テストのコードの外で `testUtils` と `better-auth/test` を import すると落とす。`testUtils.saveUser` は `validateUserInfo` を通って断られるので、テストでは drizzle で `user` と `account` の行を入れる
- Better Auth の既定に頼らず、次の4つを `createAuthOptions` に書く（#350）。既定は版を上げたときに黙って変わり、`rateLimit` のように `NODE_ENV` で決まるものもある。Worker の実行時には `NODE_ENV` が無いので、本番でも開発の側の既定で動く（#341 のコメントで 2026-11-20 に確かめた）。`create-auth.test.ts` が、書いた値を `toMatchObject` で固定し、振る舞いも確かめる
  - `account.storeStateStrategy: 'cookie'`: ログインの state を、D1 の `verification` ではなく、暗号化した Cookie（`better-auth.oauth_state`、10分）に入れる。既定では、ログインを始めるたびに D1 へ1行書くので、ログイン前の誰でも D1 の枠を使えた。テストは、ログインを始めても D1 に行が増えないことを確かめる
  - `onAPIError.errorURL: '/login'`: state の Cookie が無い・壊れているなど、画面が頼んだ戻り先（`errorCallbackURL`）を読めない失敗も、ログイン画面へ `?error=` を付けて戻す。書かないと、Better Auth の HTML のエラーの画面（`/api/auth/error`）をアプリのオリジンで返す。`/api/auth/error` を開いたときも、ここへ 302 する。ログイン画面は、知らない `error` の値も「ログインできなかった」として出す
  - `account.accountLinking.enabled: false`: ホストは GitHub の1つのアカウントでだけログインするので、ほかのアカウントを同じ `user` に結ぶ経路を切る
  - `rateLimit.enabled: false`: Better Auth の絞り込みは使わない。`disableIpTracking` のもとでは IP を読めず、`true` にしてもどの要求も数えずに通す（better-auth 1.7.28 の `resolveRateLimitConfig`）。効かない `true` を書いて守っているように見せない。ログインの開始は、API の Worker の絞り込み（#356）で数える（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）
- `/api/auth/*` の本文は、全体の守りで4KiBまでにする（[HTTP の守り](#http-の守り)）。ログイン前に届く経路なので、Better Auth が本文を検査する前に止める。`auth/body-limit.test.ts` が、ログインの開始で境目と `Content-Length` のない本文を確かめる
- `BETTER_AUTH_URL`（画面の Worker の URL）と秘密の値は、`apps/api/wrangler.jsonc` の `secrets.required` に並べている。こうすると `wrangler types` が `.dev.vars` に頼らず、どれかを入れ忘れると `wrangler deploy` が失敗する。URL は秘密ではないが、`vars` の値はデプロイのたびにファイルの値へ戻るので、上書きを忘れると GitHub のコールバックが黙って localhost へ飛んでしまう。手元では `apps/api/.dev.vars` に、テストでは `vitest.config.ts` で値を渡す

## WebSocket の入口

- 入口は2つある。ホストは `/api/rooms/:roomId/ws/host`、回答者は `/api/rooms/:roomId/ws/play` からつなぐ
- ホストの WebSocket の入口は、`Origin` を確かめ、cookie のセッションから `ownerId` を引いて DO へ渡す
- `routes/ws.ts` は次の順に確かめる。`Origin` が `new URL(c.req.url).origin` と同じか（違えば 403。ないときも 403 で、cookie を読む前に断る）、`Upgrade` があるか（なければ 426）、IP ごとの接続の数が上限の中か（超えたら 4503。[要求の絞り込み](#要求の絞り込み)）、部屋の ID が小文字の16進64文字で `idFromString` に通るか（通らなければ `refuseConnection('room_not_found')` で 4404）。ホストの入口は、そのあとで `requireHost` を通す
- Worker は、ブラウザのリクエストをそのまま DO へ渡さない。`room/connections.ts` の `roomRequest` が、`Upgrade` と、ホストなら内部用の持ち主のヘッダーだけを持つ新しいリクエストを作る。そのため cookie や偽の持ち主のヘッダーは DO に届かない
- `index.ts` は `wsRoutes` を `roomRoutes` より先に登録する。`roomRoutes` の `csrf()` と `requireHost` が `/api/rooms/*` 全体にかかるため。順番を入れ替えると、回答者の入口が 401 になってテストが落ちる
- DO の `fetch` は同期で動く。初期化されていない部屋と、持ち主でないホストには、4404 `room_not_found` で閉じる（`refuseConnection`）。これは `ended_at` より先に確かめるので、ほかのホストの部屋は、HTTP API の 404 と同じく、ない部屋に見える（S1）
- ブラウザの WebSocket を HTTP のステータスで断ってはいけない。ブラウザはそれを読めず 1006 に見えるので、クライアントがいつまでもつなぎ直してしまう。HTTP 404 を返すのは、`readRoomEntry` が読めないリクエスト（ブラウザからは来ない）だけ
- DO は、その ID が部屋の持ち主のときだけ、アタッチメント `{ role: "host", ownerId }` を記録する。終わった部屋は、ホストを 4410 `room_ended` で断る（`refuseConnection`）。受け入れたホストには `hostReady`、`participants`、送り直しの順に送る。どれも同期の `fetch` の中で、101 を返す前に送るが、届くのはクライアントが開いたあとになる

## 進行の操作

- 進行の操作は、ホストの役割の接続からだけ受け付ける。`webSocketMessage` は `isHostCommand` とアタッチメントの役割を確かめ、回答者の接続には `not_host` を返す。`handleHostCommand`（`room/handlers/host-commands.ts`）はそのあとに動く
- 進行の順番は、protocol の `room-flow.ts` にある純粋な関数 `transition` が決め、表でテストしている。ホストの画面の `canSend(room, command)` はそれを包んでいるので、ボタンが押せるのは、DO がその操作を受け付けるときとちょうど同じになる。段階や `questionIndex` が合わない操作には `invalid_state` を返す
- 進行の表は `fixtures/room-flow.json` にあり、TS のテストはそれを読んで回す。進行の順番は `ws.schema.json` に入らないので、Go で書き直すときも同じ JSON を読み、表を二重に持たない。どの行も `questionCount` をはっきり書き、`expected` には関数の戻り値をまるごと書く。JSON の段階や操作は文字列に広がるので、テストは protocol のスキーマで parse してから使い、打ち間違えた段階や操作はここで落ちる。protocol のスキーマは前方互換のために知らないキーを捨てるので、余計なキーは parse の前後を比べるテストで見つける。fixture のためにスキーマを strict にはしない
- 締切のあとの進み方は、① `revealed` → ② `fastest` →（③ `standings`）→ 次の `showQuestion`、最後の問題のあとは `showFinalRanking` だけ。`canShowStandings` は最後の2問で ③ を断るので、2問以下の部屋では ③ は出ない
- `retryQuestion` は締切の前（`question`/`accepting`）だけ使える。その問題の `answers` を消し、`question` へ戻して `questionShown` を送り直す。`endRoom` はどの段階からでも使え、未確認の接続も含めたすべての接続を 4410 `room_ended` で閉じる。[寿命](#部屋の寿命と片づけ)で終わるときも同じ処理を通る
- `applyHostCommand` は、状態を読み、`transition` を呼び、`room`（とやり直しの `DELETE`）を1つの `transactionSync` で書いてから配る。`questions.correct_index` は自分では読まず（S2）、D1 にも `fetch` にも触れない（P1）。`questionShown` には選択肢を入れず、`answeringStarted` で足す。①②③と最終結果は、コミットのあとに `sendResults` を呼んで送る

## 締切と採点

- 締切の採点（`room/handlers/close-question.ts`）: `closeAnswering` で、段階を `revealed` へ進めるのと同じ `transactionSync` の中で `scoreQuestion` が動く。`correct_index` を読み、各回答を `scoreAnswer` と `quickBonusPoints` で採点し、`question_scores` に `points` と `bonus_points` を書く（部屋のスキーマの v3、`CHECK (bonus_points BETWEEN 0 AND points)`。回答した人の行だけを書き、行がなければ0点）。最後に `questions.closed_at` を書く。`closed_at` がすでにある問題は飛ばす
- `initialize` のほかで `correct_index` に触れるのは、`scoreQuestion` と `results.ts` だけ。選択肢のコメント（`questions.choice_comments`、部屋のスキーマの v4）も正解の手がかりになるので同じ扱いにし、`initialize` のほかでは `readQuestionOutcome` だけが読む。締切の前に配るものを作る `readQuestionRow` の SELECT には足さない
- `room.deadline_at`（部屋のスキーマの v2）は、受け付け中で部屋が終わっていない間だけ `now + limit_ms` を持つ。alarm の `closeAnsweringIfDue` は、同じ `applyHostCommand` を通して `closeAnswering` を送る。そのため、alarm がもう一度動いても締切が見つからず、何もしない
- alarm は1分ほど遅れることがある。そのため `handleHostCommand` は、どの操作を当てる前にも `closeAnsweringIfDue` を呼ぶ。そうしないと、締切を過ぎた `retryQuestion` が確定した回答を消してしまう。`handleAnswer` も同じ理由で、受け付け中かを確かめる前に呼ぶ。こうすると、締切を過ぎた回答は、alarm が動く前でも `not_accepting` になる

## 結果と送り直し

- 結果（`room/results.ts`）は保存しない。`readQuestionOutcome` が、締め切った問題の結果を `question_scores` と `answers` から決まった数のクエリで組み立て直し（P4）、純粋な関数 `revealedFor`/`myResultsFor`/`fastestFor`/`standingsFor`/`finalRankingFor` が scoring の関数を使って protocol のメッセージにする
- ① はホストに `revealed` を送り、回答者にはそれぞれ自分の `myResult` だけを送る。`myResult` の `bonusPoints` は `question_scores` から読み、計算し直さない（画面の `QuestionResult` は `bg-choice-4` のバッジで出す）。②③と `finalRanking` は全員に送る。送り直しも同じ関数を呼ぶ
- 選択肢のコメント（F20）は、投影にだけ出すので `revealed` の `choiceComments` にだけ載せ、`myResult`・②・③ には足さない。こうして見張る場所を `revealedFor` の1か所にする。コメントのない問題と、v4 の前に作った部屋（列が NULL）は空の配列にする。部屋は作ったときの写しなので、あとで直したコメントは開いている部屋に入らない
- 送り直し（`room/resend.ts`）: `joined`/`resumed`/`hostReady` のあとで、`resendCurrentPhase` がその接続にだけ、今の問題の流れを最初から `QUESTION_FLOW` の順に、今の段階まで送る。`questionShown`、`answeringStarted`（`remainingMs` は `max(0, deadline_at - now)`、締切のあとは0）、①（ホストには `revealed`、回答者には自分の `myResult`）、②、③ の順。クライアントのストアは別の `questionId` のメッセージを捨てるので、`questionShown` を先に送る必要がある
- 受け付け中なら、ホストには `answerProgress` も送り、すでに回答した回答者には `answerAccepted` も送る。`final` では `finalRanking` だけを送り、`lobby` では何も送らない。`results.ts` に届くのは締切のあとだけなので、送り直しが `correctIndex` を早く運ぶことはない（S2）。そこにある `questionShownOf`/`answeringStartedOf`/`answerProgressOf` は、`host-commands.ts` と `answer.ts` が配るときにも使う
- 前の順位（`rankUp`、一番順位を上げた人、③ の `rankChange` に使う）には、`joined_at` が前の問題の `closed_at` 以前の参加者だけを入れる。そのため、あとから入った人が順位を上げた人に数えられることはない。1問目には前の順位がない
- ③ の各行の `rankChange` は、scoring の `rankChanges` が前と今の順位の数字を比べて決める（上がった幅・変わらない・下がった・途中参加で、下がった幅は持たない。1問目は全員 `null`）。どの印を出すかまでサーバーが決めるので、画面は順位を数えない。`rankUp` と一番順位を上げた人は、そこから上がった幅だけを取る `rankUps` を使うので、矢印は上がったときだけになる
- 順位に関わる情報（`position: hidden`、`fastest.ranksHidden`）は、`canShowStandings` が false のときにちょうど伏せる。そのため、2問以下の部屋では、どの問題でも伏せる

## 回答者の参加とつなぎ直し

- 回答者は、cookie を読まない別の入口を使う（[ADR 0004](../adr/0004-player-identification-and-reconnection.md)）
- クライアントは32バイトの秘密を作り、部屋ごとに localStorage へ置き、WebSocket の最初のメッセージで `join { name, token }` か `resume { token }` を送る。秘密は URL にもログにも入れない
- DO は SHA-256 のハッシュだけを持ち、ハッシュどうしを `timingSafeEqual` で比べる
- アタッチメントが `null` の接続は未確認の接続で、`join` か `resume` しか送れない。それ以外には `error { code: 'not_verified' }` を返す
- `room-do.ts` の `webSocketMessage` が、メッセージを decode してアタッチメントで振り分ける。メッセージの種類ごとの処理は `room/handlers/` に置く（今は `join.ts`・`resume.ts`・`host-commands.ts`・`answer.ts`・`close-question.ts`）。送るときは `room/send.ts` の `send`/`broadcast`/`sendToHosts` を使う。`send` は `OPEN` でない接続を飛ばし、`broadcast` はホストと回答者の接続にだけ届け（未確認の接続には届けない）、`sendToHosts` はホストの接続にだけ届ける
- `handleJoin` は先に `hashToken` を await し、そのあとで、接続がまだ `OPEN` で、アタッチメントがまだ `null` かを確かめ直す。`crypto.subtle.digest` はストレージの呼び出しではないので、その await の間に、alarm や新しい接続がタイムアウトで接続を閉じることがあり、同じ接続の2回目の `join` も通りうる
- 名前の重なりは `normalizeName` で比べる（protocol の `removeInvisibleCharacters` で見えない文字を取り除いてから NFKC で正規化し、前後の空白を取る。大文字と小文字は区別する）。NFKC を先にすると、見えない文字を除いて初めて隣り合う「か」と濁点（U+3099）が合成されず、「が」と別の名前になる。NFKC が見えない文字を新しく作らないことは、`normalize-name.test.ts` がすべての文字で確かめる。見えない文字は、ZWJ や異体字セレクタを含むすべての `\p{Default_Ignorable_Code_Point}` と、記号だが空白に見える点字の空白（U+2800）。protocol の名前の確認が文字の種類で断るのは Cc・Cf と、行や段落を区切る Zl・Zp だけなので、こうしないと、Cf の外の見えない文字でほかの人になりすませてしまう。見た目の似た別の文字（キリル文字など）はまとめない（脅威モデルの受け入れたリスク）
- protocol の `playerNameSchema` も、同じ `removeInvisibleCharacters` で除いてから、空の名前と、結合文字（`\p{M}`）が `NAME_MAX_COMBINING_MARKS`（3）を超えて続く名前を断る。ZWJ や異体字セレクタを間にはさんでも同じ文字の上に重なるので、除いてから数える。片方だけで除くと、検査を通った名前が DO で空になり、画面が理由を出せない。`normalize-name.test.ts` が、すべての文字について2つが食い違わないことを確かめる。DO も、正規化して `''` になる名前は念のため `invalid_message` にする
- 断った `join` は `room_ended`/`room_full`/`name_taken` で閉じる。形の悪い秘密はハンドラまで届かない。`decodeClientMessage` が `invalid_message` で断るため
- `handleResume`（`room/handlers/resume.ts`）も、同じく await してから確かめ直す。`resume` は `participantId` を持たないので、`participants` の行（多くて50）をすべて読み、ハッシュを `timingSafeEqual` で比べる。`WHERE token_hash = ?` は使わない。秘密が違えば、部屋が終わっていても `resume_failed` で閉じる。端末は `room_ended` を受けると遊んだ人むけのお礼を出すので、行のない秘密（`join` が届く前に離れた人）に返さない。秘密が合えば、終わった部屋は `room_ended` で閉じ、`RESUME_WINDOW_MS`（`joined_at` から6時間）を過ぎていれば `resume_failed` で閉じる。終わった部屋では、6時間を過ぎた参加者にも `room_ended` を返す。`resumed.score` は `sum(question_scores.points)`
- X1: `resume` が通ったら、`closeReplacedConnections`（`room/replace-connection.ts`）が、同じ `participantId` のアタッチメントを持つほかの接続を、`resumed` を送る前に 4301 `replaced` で閉じる。`join` はこれを呼ばない。`participantId` が新しいため。`CLOSING` の接続にもう一度 `close()` を呼んでも例外にはならない（2026-10-12 に確かめた）
- 同じ参加者の新しい接続は古い接続を閉じ、古いタブは自動ではつなぎ直さない
- `participantId` は、いつもアタッチメントから取る。メッセージの本文からは取らない
- テストの `test/room-socket.ts` には `joinPlayer`・`resumePlayer`・`connectHost` がある。`connectHost` は `hostReady` と `participants` を先に読むので、待機中のテストはそのあとに配られたものだけを見る。`resume` も、その接続に `resumed` のあとで `participants` を送る。`evictDurableObject(stub, { webSockets: 'close' })` は古いクライアントを 1006 で切る。ただの evict は接続を残すので、次の `resume` がそれを 4301 で置き換える
- 未確認の接続は `acceptedAt:<ms>` のタグ（`pending-timeout.ts`）を付けて受け入れ、10秒後に 4408 `join_timeout` で閉じる。閉じるのは DO の `alarm()` と、数える前の `acceptConnection` の両方
- `scheduleAlarm`（`room/alarm.ts`）は、次の alarm を状態から計算し直す。いちばん古い未確認の接続の期限、`room.deadline_at`、[部屋の寿命](#部屋の寿命と片づけ)のうち一番早いものにし、`getAlarm()` からは決めない。部屋を作ったとき、回答者がつながるたび、`startAnswering` のとき、部屋を終えたとき、`alarm()` の最後に動く。予定のない部屋の DO が起きたときにも動く

## 部屋の寿命と片づけ

期間は要件 S5 にあり、値は `room/lifetime.ts` だけに書く。時刻は `room.created_at` と `room.ended_at` から毎回計算するので、列は足していない。

- 終わらせていない部屋は、作ってから3日（`ROOM_LIFETIME_MS`）で終わる。`endRoomIfExpired`（`room/handlers/host-commands.ts`）が、ホストの `endRoom` と同じ `applyHostCommand` を通すので、全員が 4410 `room_ended` で閉じる。終わらない部屋の ID は、いつまでも使える参加の鍵（S3）になるので、寿命を設ける。長さは、前日や週末の前に部屋を作って URL を配っても、本番の最中に切れないように決めた
- 終わった部屋は、終わってから7日（`ENDED_ROOM_RETENTION_MS`）で片づける。`purgeRoom` が、残っている未確認の接続を 4404 で閉じ、`ctx.storage.deleteAll()` で SQLite の中身と alarm の予定をすべて消す（`compatibility_date` が 2026-02-24 以降なら alarm も消える。2026-12-25 に確かめた）
- `deleteAll()` は表ごと消すので、続けて `migrate` を流して空の表を作り直す。流さないと、メモリに残った DO への次の要求が「表がない」で落ちる。間に別の要求が入らないよう、2つを `blockConcurrencyWhile` で包む
- 片づいた部屋は、`initialize` の済んでいない部屋と同じに見える。つなぐと 4404 `room_not_found` で閉じ、`summary` は `null` を返すので、次に一覧を開いたときに D1 の行も消える（ADR 0018）。片づくまでの7日は、遊んだ人の `resume` に `room_ended` を返せる
- alarm は遅れることがあるので、`fetch` は接続を受け付ける前に、`webSocketMessage` はメッセージを処理する前に、`endRoomIfExpired` を呼ぶ。寿命を過ぎた部屋では、開いたままの接続からの操作・回答・`join` も通らない。`summary` は書かずに、寿命を過ぎた部屋も `null` にする
- `join` と `resume` は、`hashToken` の await のあとには寿命を確かめ直さない。期限の前に届いたメッセージを受けただけで、直後の alarm か次のメッセージで部屋が終わり、その接続も閉じるため
- `alarm()` は、部屋の行がなければ何もしない。片づけたあとにもう一度動いても落ちない
- コンストラクタは、部屋の行があるのに `getAlarm()` が `null` なら、予定し直す。寿命の仕組みより前に作った部屋と、alarm の再試行が尽きた部屋を、次に起きたときに拾うため。誰も起こさない古い部屋は残る（[脅威モデル](../security/threat-model.md#寿命の仕組みより前に作った部屋のデータが残ること)）
- `runDurableObjectAlarm` と `evictDurableObject` を使うテストは `room/lifetime.test.ts` にある

## 同時に起きる処理の約束

- 接続の上限は、`acceptWebSocket` の前に `getWebSockets()` で数える。その間に await を挟まない。`countOpenConnections` は `OPEN` の接続だけを数える。DO が閉じた接続は `CLOSING` のまま一覧に残るため
- 上限は入口ごとに分ける。回答者の入口は100（未確認の接続を含む）、ホストの接続は別に5で、アタッチメントの役割で見分ける。回答者の入口にどれだけ接続が押し寄せても、ホストを締め出してはいけない（#69）
- 上限を超えたら、`acceptConnection` は `accepted` の接続を返さず、`refuseConnection` が `server.accept()`（hibernation できず、`getWebSockets()` にも入らない）を呼んで 4503 `connection_limit` で閉じる。こうすると、クライアントはほかの失敗と見分けられる
- `join` の確かめ（NFKC で正規化して前後の空白を取った名前の重なり、protocol の50人の上限 `MAX_PARTICIPANTS`。ホストの待機画面もこの数を出す）と行の追加は、await のない同期の SQL で行う
- 1問に1回だけの回答は、`UNIQUE(question_id, participant_id)` と、受け付け中かの確かめを1つのトランザクションで行って守る
- `handleAnswer`（`room/handlers/answer.ts`）は、回答者の役割の接続からだけ `answer` を受け付ける（ホストの接続には `invalid_state`）。1つの `transactionSync` の中で、受け付け中の問題を読み（段階が `accepting` でない、部屋が終わっている、`questionId` が今の問題でない、のどれかなら `not_accepting`）、`choiceIndex` をその問題の選択肢の数と比べ（`invalid_choice`）、`ON CONFLICT (question_id, participant_id) DO NOTHING` で入れて、`rowsWritten`/`changes()` が0なら `already_answered` にする。`INSERT OR IGNORE` は使わない。CHECK の違反も飲み込むので、`already_answered` に見えてしまう
- `answers.elapsed_ms` には `normalizeElapsedMs(flooredElapsedMs(申告, now - 受付の開始), limitMs)` の値を入れる。クライアントの値を使う（P2）が、受付を始めてからの時間から通信の余裕を引いた値より小さくはしない（Z1）。受付を始めた時刻は表に持たず、`readAcceptingQuestion` が `deadline_at - limit_ms` で求めるので、つなぎ直しても変わらない。`now` は `closeAnsweringIfDue` と同じ、`handleAnswer` の頭で1回だけ読んだ値。`limitMs` を超える値は断らずに `limitMs` に切り詰め、負の値は decode で `invalid_message` になる。`answerAccepted` は保存した値を返す。`answerProgress` はホストの接続にだけ送り、回答者には送らない
- 受付中に `join` が通ったら、`handleJoin` は `currentAnswerProgress`（`room/resend.ts`）で今の回答数を作り直し、ホストへ送る。受付中に入った人も分母に入るので、送らないと分母が古いまま残り、まだ答えていない人がいるのに進行画面が「全員が回答しました」と出す（#336）。`resume` は人数を変えないので送らない

## 送り続ける接続を切る

開いた WebSocket で送るメッセージは Worker を通らないので、API の Worker の絞り込みでは数えられない。届いたメッセージは20通で DO の要求1回に数えられ、1本の接続から毎秒1000通送ると、1日の枠に約33分で届く。部屋の DO が接続ごとの違反を数え、送り続ける接続を 4429 `message_violation` で閉じる（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）。数え方と値は `room/violations.ts` の `ViolationCounter` だけにある。

- `webSocketMessage` は、まず `OPEN` でない接続のメッセージを捨てる。部屋の DO が閉じた接続（違反・`replaced`・`room_ended` など）からも、端末が close を返すまでは届くため。数えると、違反で閉じたときに消した数から数え直せて、窓の上限が効かない。閉じたホストの接続からの進行操作も通さない
- そのあと、読む前に次の順で確かめる
  1. `countMessage`: 形の正しいメッセージも含めて数え、10秒の窓で30通（`MAX_MESSAGES_PER_WINDOW`）を超えたら閉じる。窓は動かない（接続ごとに、窓が過ぎてから届いた最初のメッセージで次の窓が始まる）ので、窓の境目をまたげば短い間に最大60通近く通る。それでも続けて送れるのは毎秒3通で、1本では DO の要求の1日の枠の約13%しか使えない。正しい端末は、回答が1問に1通、ホストの進行操作が1問に5通ほどで、人が押す速さなので届かない
  2. protocol の `isTextFrameWithinLimit`: バイナリと1,024文字を超えるフレームは、画面のコードからは送られないので、1回で閉じる。`decodeClientMessage` も同じ関数を使うので、長さの規則は protocol の1か所にある
  3. decode の失敗（JSON として読めない、仕様に合わない）: `countInvalid` で数え、接続を開いているあいだに合わせて5回（`MAX_INVALID_MESSAGES`）で閉じる。4回までは `invalid_message` を返す。画面と API の版がずれたときは正しい端末も送りうるので、1回では閉じない
- 形は正しいが受け付けないもの（`invalid_state`・`not_host`・`not_verified`・`already_answered` など）は違反に数えない。ボタンの2度押しや、つなぎ直した直後の古い画面からも送られるため。送り続ければ 1. で閉じる
- 数は `RoomDurableObject` の `violations`（`Map<WebSocket, …>`）にだけ持ち、SQLite にも attachment にも書かない。書けば、数えるたびに守りたい枠を使う。休止すると消えて数え直しになるが、休止するのは要求がしばらく途切れたときだけなので、送り続ける相手には効く。attachment に持たないのは、未確認の接続の attachment が `null`（ADR 0004）で、その意味を変えずに使えないため
- 閉じた接続の数は、`webSocketClose` と `webSocketError` で消す。部屋の DO が自分で閉じた接続（`room_ended`・`replaced` など）でも、端末が close を返すと `webSocketClose` が呼ばれる（`web_socket_auto_reply_to_close` の下で、`violations.test.ts` が確かめる）
- 画面は 4429 でつなぎ直さず（`shouldReconnect`）、秘密も消さない（`rejectionOf`）。「ページを読み込み直してください」が出て、秘密を localStorage に保存できた端末なら、読み込み直して resume で戻れる（保存できなかった端末は戻れない。[frontend.md の「回答者の参加」](frontend.md#回答者の参加)）。版のずれなら、読み込み直すと新しい画面になって直る
- テストの `drain` は、区切りに読めない文字列ではなく `resume` を送る（[testing.md の「HTTP と WebSocket のテストの道具」](testing.md#http-と-websocket-のテストの道具)）。読めない文字列では、5回目の `drain` で接続が閉じる

## メッセージの形

`packages/protocol` に、WebSocket のメッセージ、close code、問題セットの形、HTTP のリクエストと応答の形（`src/http/`）の zod スキーマを置く。画面は Hono RPC ではなく、このスキーマで HTTP API を呼ぶ。そのため画面は Hono に頼らない。`hc` の型は TypeScript のサーバーの型なので、接続先を Go 版に替えると実物とずれる。zod の検証なら、どちらのサーバーにも同じように効く（[ADR 0011](../adr/0011-hono-api-contract.md)）。

- 部屋の DO は、受け取ったものを `decodeClientMessage` で decode し、`encodeServerMessage` を通して送る。どちらも知らない項目を取り除くので、紛れ込んだ `participantId`・`correctIndex`・`rank` が外へ出ることはない
- サーバーのメッセージに足す項目には `.default()` を付ける（`myResult.bonusPoints` は `.default(0)`、`standings` の各行の `rankChange` は `.default(null)`）。こうすると、新しい画面が古い API（Go 版に向けたときや、v1.3.0 までのタグに `web` で戻したあとの API）のメッセージを受けても捨てない（[deploy.md の「何が動くか」](../runbooks/deploy.md#何が動くか)）。`ws.schema.json` は出力の形で書くので、その項目はそこでは必須のまま残る。DO はメッセージを出力の型（`MyResult`）で作るので、その項目を落とすこともできない
- `schema/ws.schema.json` は生成したもので、Go 版を作るときの正本になる。スキーマを変えたら次を動かす。ファイルが古いとテストが落ちる

  ```sh
  pnpm --filter @zubatto-quiz/protocol run schema
  ```

- `schema/openapi.json`（OpenAPI 3.1、`src/openapi.ts`）は、HTTP API（`/api/question-sets` と `POST /api/rooms`）の同じもので、同じ `schema` スクリプトで書き、同じように確かめる。リクエストの本文は `toDef(schema, 'input')`、応答は `'output'` で書く。OpenAPI 3.1 は zod の JSON Schema 2020-12 をそのまま受け取る
- 仕様は手で書くので、ルートを足しても `openapi.json` には自動で載らない。`apps/api/test/openapi-routes.test.ts` が Hono の `app.routes` と `paths` を両方向に比べ、片方にしかない操作があれば落ちる。ルートを足したり消したりしたら、`src/openapi.ts` を直し、`schema` で書き出す。仕様に書かない経路（`/api/health`、`/api/auth/*`、WebSocket の入口）は、そのテストの `NOT_IN_SPEC` に理由と一緒に並べる。もうないルートの行が残っていても落ちる
- ルートのステータスコードを変えたら、その `responses` も直す。404 や 409 の書き忘れは CI では落ちないので、`openapi.json` の差分と、手元の[契約テスト](testing.md#契約テスト)で見る。全体の守りの 403・413（[HTTP の守り](#http-の守り)）と、JSON として読めない本文の 400 は `text/plain` になる。非 GET の操作を足したら、403・413 と `x-body-limit-bytes` も書く（403・413 は `openapi.test.ts`、上限の値は `test/route-guards.test.ts` が確かめる）。JSON Schema で書けない条件（`.refine()`、`.trim()`）は、`.meta({ description })` か `info.description` に書く
- テストは、コミットしたファイルに `@readme/openapi-parser` の `validate` をかける。`validate` は `$ref` をその場で解決して書き換えるので、呼ぶたびにファイルを読み直す
- `@hono/zod-openapi` も Swagger UI も本番の Worker には入れない（[ADR 0011](../adr/0011-hono-api-contract.md)）。仕様を見て API を試すときは、`vite dev` か E2E の環境の Swagger UI（`/api/docs`）を使う（[testing.md の「Swagger UI で HTTP API を試す」](testing.md#swagger-ui-で-http-api-を試す)）。サーバーを動かさずに読むだけなら、リポジトリの直下で次を動かし、1つの HTML ファイルにして見る。CLI v2 の `preview` は Redocly のプロジェクト用で、1つのファイルは開けない（2.57.0 で 2026-10-18 に確かめた）

  ```sh
  pnpm dlx --package=@redocly/cli@<ver> redocly build-docs packages/protocol/schema/openapi.json -o .playwright-mcp/openapi.html
  ```

- `tsconfig.json`（node の型あり）はエディタとテストのためのもの。`tsconfig.lib.json` は、テストでない `src/` を ambient な型なしで確かめる。そのため、Workers・DOM・node に頼ると `pnpm run tsc` が落ちる

## D1 のスキーマ

`apps/api/src/db` に、Better Auth のテーブル、`question_sets`、`questions`、`host_allowlist`、`rooms` の drizzle のテーブルを置く。`createDb(env.DB)` で使う。

- `schema/auth.ts` は Better Auth の CLI（`auth`、前の名前は `@better-auth/cli`）が出力したもの。CLI には設定ファイルが要る。Better Auth を上げたときやプラグインを足したときに作り直す。`account` に手で足した `(provider_id, account_id)` の unique は残す。Better Auth は、重なった行のあるアカウントを引くのを断るため
- `questions.choices` は JSON の配列の列。DB の CHECK 制約は、protocol の `questionSchema` の決まり（選択肢は2〜4個で、どれも文字列、正解の番号が範囲内、F9 の上限）を写したもので、数は protocol の定数から取る
- `questions.choice_comments` も JSON の配列の列で、NULL を許す（コメントのない問題と、列を足す前の行）。CHECK は付けない。SQLite では表を作り直さないと CHECK を足せず、マイグレーションが列を足すだけで済まなくなるため。決まりは protocol の `questionSchema` だけで確かめる
- 問題の INSERT は、D1 の1文に渡せる値の上限（100個）に収まるよう、`QUESTIONS_PER_INSERT`（100 ÷ 列の数）問ずつに分ける。列を足すと1文に入る問題が減るので、`repository.test.ts` で100問のセットを作れることを確かめる
- `migrations/` は生成したもの。次で作り、SQL を手で直さない。oxfmt は `migrations/meta` を飛ばす。デプロイしたマイグレーションには新しいものを足すだけにし、古いコードでも動くように、足すだけの変更にする（[ADR 0005](../adr/0005-infrastructure-management.md)）

  ```sh
  pnpm --filter @zubatto-quiz/api run db:generate --name <name>
  ```

- 次で、`vite dev` が使う手元の D1（`apps/web/.wrangler/state`）に当てる

  ```sh
  pnpm --filter @zubatto-quiz/api run db:migrate:local
  ```

- テストでは、`test/apply-migrations.ts` がテストのファイルごとに `migrations/` を当てる。vitest-plugin はテストの間で D1 を空にしないので、`beforeEach` でテーブルを空にする。drizzle は D1 のエラーを包むので、`cause.message` で確かめる

## 部屋の DO の SQLite

`apps/api/src/room` では drizzle を使わず、`ctx.storage.sql` をそのまま使う。こうして `join` の確かめと行の追加を同期のままにする。

- `schema.ts` の `ROOM_MIGRATIONS` に、版ごとに1つの SQL の文字列を置く。コンストラクタが `blockConcurrencyWhile` の中で `migrate` を動かし、各版とその `schema_migrations` の行を1つの `transactionSync` で当てる。デプロイした版は直さず、新しい版を後ろに足す
- DO の SQLite は `PRAGMA user_version` に対応していない（2026-10-12 に確かめた）。そのため版は `schema_migrations` に持つ
- テーブルは `STRICT` にする。`participants.join_order` は rowid の別名で、採点の `joinOrder` になる。参加で書くのは `participants` の行だけ（ADR 0004 の DD7）で、合計の得点は `sum(question_scores.points)`。`questions.closed_at` は締切の採点が済んだ問題の印で、alarm がもう一度動いてもその問題は飛ばす（A3）
- 値は `?` で渡す。数も含めて、文字列に埋め込まない
- `attachment.ts` に `Attachment`（`host` / `player` / `null` = 未確認）と、`getAttachment`・`setAttachment` を置く

## 採点の関数

`packages/scoring` に、F11・F14・F15 の純粋な関数を置く。部屋の DO は結果を保存して配るだけで、点や順位を自分では計算しない。

- 配点は `config.ts` だけで変える（M2）。`defaultScoring` には F12 の `quickBonus`（1.00秒以内、1.00秒ちょうどを含む、+200点）が入っているので、`maxPointsPerQuestion` と F15 の `remainingMaxPoints` は1問1,200点になる。`quickBonusPoints` は `scoreAnswer` のうちのボーナスの部分。要件定義書の表のボーナスなしの列が要るテストは、`fixtures/score.json` の `configs.withoutQuickBonus` を渡す
- 点と順位のテストの表は `fixtures/score.json` と `fixtures/ranking.json` にあり、TS のテストはそれを読んで回す。採点と同点の扱いは `ws.schema.json` に入らないので、Go で書き直すときも同じ JSON を読み、表を二重に持たない。どの行も `joinOrder` をはっきり書き、`expected` には関数の戻り値をまるごと書く。`configs.default` は `defaultScoring` と同じ値で、ずれたら `defaultScoring` のテストが落ちる。例外の文言のように TS の実装に頼るものだけは、テストに残す
- 経過時間は `normalizeElapsedMs` で1回だけ正規化し、その値を表示・得点・ボーナス・最速の回答に使う（P2）
- `flooredElapsedMs` は、申告の時間と「サーバーから見た経過時間 − `ANSWER_TIME_ALLOWANCE_MS`」の大きいほうを返す純粋な関数で、正規化はしない。時刻は呼ぶ側が読む。正直な端末の時計は配信を受けて選択肢を描いてから動くので、申告はサーバーの経過時間より「下り + 描画 + 上り」のぶん小さい。余裕（1秒）はこの差を吸うための値で、ごまかした端末が縮められる時間の上限でもある。差が1秒を超えた正直な回答は、下限が申告を上回り、記録される時間が長くなることがある（0.01秒単位の切り捨てで変わらないこともある）。根拠は `config.ts` のコメントにある。表は `fixtures/score.json` の `flooredElapsedMs` と `answerTimeAllowanceMs`
- 同点のときの決め方は、要件定義書の[「同点のとき」](../requirements/zubatto-quiz.md#同点のとき)にある。`positionOf` は protocol の `playerPosition` の形から `rankUp` と `hidden` を除いたものを返し、締切の集計がそれを足す
- `packages/protocol` と同じく、`tsconfig.lib.json` がテストでない `src/` を ambient な型なしで確かめる
