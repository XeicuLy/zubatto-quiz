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

API への要求は、どのルートでも、着く前に同じ確認を通る。ルートごとに書くと付け忘れるので、`http/guards.ts` の1か所にまとめている（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）。

```mermaid
flowchart TB
  A["要求"] --> B{"自分の画面から<br/>送られたか"}
  B -->|はい| C{"本文の大きさは<br/>上限の中か"}
  C -->|はい| D["ルート"]
  B -->|いいえ| E["403 で断る"]
  C -->|いいえ| F["413 で断る"]
```

- **送り元の確認**は、よそのサイトが、ログイン中のホストになりすまして書き込むのを防ぐ。送り元は `Origin` ヘッダーで見分ける。読むだけの GET は確かめない
- **大きさの確認**は、とても大きな本文を読ませて、サーバーを忙しくさせる攻撃を防ぐ
- どの応答にも、中身の型の推測とキャッシュを止めるヘッダー（`nosniff`・`no-store`）を付ける
- 手元から curl などで書き込みを試すときは、`Origin` ヘッダーを付ける

## 要求の絞り込み

短い時間に多すぎる要求を断り、無料枠が速く尽きるのを防ぐ（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）。数えるのは次の3つ。

| 数えるもの       | 誰ごとに数えるか   | 断り方                   |
| ---------------- | ------------------ | ------------------------ |
| 部屋への接続     | IP アドレス        | 理由を付けて接続を閉じる |
| ログインの開始   | IP アドレス        | 429 を返す               |
| ホストの書き込み | ログイン中のホスト | 429 を返す               |

- 会場の人はみんな同じ IP アドレスに見えるので、部屋への接続の上限は、会場の全員が一度に入っても通る数にしている
- Cloudflare が数えるのは、だいたいの数。上限を超えても、しばらく通ることがある。1日の無料枠そのものは守れない（[脅威モデル](../security/threat-model.md)）

上限の値は `apps/api/wrangler.jsonc` に、コードは `http/throttle.ts` にある。

## 問題セットと部屋を作る

ホストが作った問題セットは D1 に、遊んでいる部屋の状態は部屋の DO に置く。部屋を作るときに問題セットをまるごと写し、そのあと部屋は D1 を読まない。だから、D1 が遅くても進行は止まらず、元の問題セットを編集しても、開いている部屋の問題は変わらない（[ADR 0002](../adr/0002-question-set-storage-and-room-handoff.md)）。

```mermaid
sequenceDiagram
  participant H as ホストの画面
  participant W as API の Worker
  participant D as D1
  participant R as 部屋の DO
  H->>W: 部屋を作る
  W->>D: 自分の問題セットを読む
  W->>R: 問題セットを写す
  W->>D: 「この部屋はこのホストのもの」と残す
  W-->>H: 部屋の ID と参加用の URL
```

- **自分のものだけが見える。** D1 を読み書きする関数は、どれも持ち主の ID を必ず受け取る。ほかのホストの問題セットは、ないものと同じ 404 になる
- **部屋の状態は D1 に写さない。** 2か所に置くと食い違うため。部屋の一覧は、行ごとに部屋の DO へ今の状態を尋ね、終えた部屋の行をそこで片づける（[ADR 0018](../adr/0018-list-open-rooms-in-d1.md)）
- **持てる数に上限がある。** 問題セットも部屋も、上限を超える作成は 409 で断る。同時に作っても超えない
- **状態を変えるルートは、`csrf()`、`requireHost` の順に通す。** 別のオリジンからの要求を、D1 を読む前に断る

入口は `routes/question-sets.ts` と `routes/rooms.ts`、D1 の読み書きは `question-sets/repository.ts` と `rooms/repository.ts`、部屋の一覧と片づけは `rooms/open-rooms.ts` にある。

## ホストの認証

ホストは GitHub でログインする。ただし、ホストになれるのは、許可リストに載っている人だけ（[ADR 0003](../adr/0003-host-identification-and-host-connection.md)）。ログインの処理は、Better Auth というライブラリに任せている。

ログインしたあとも、ホスト用の API は、要求のたびに次の順で確かめる。

```mermaid
flowchart TB
  A["ホスト用の API への要求"] --> B{"ログインしていて<br/>許可リストにいるか"}
  B -->|いいえ| X["401 で断る"]
  B -->|はい| C{"管理者だけの<br/>ルートか"}
  C -->|いいえ| R["ルート"]
  C -->|はい| D{"管理者か"}
  D -->|はい| R
  D -->|いいえ| Y["403 で断る"]
```

- **毎回確かめる**ので、許可リストから外した人は、次の要求から通らない
- **管理者**は、許可リストに印の付いたホスト。画面からホストを足したり外したりできる。印はコマンドでだけ付け外しする（[ADR 0013](../adr/0013-host-admin-role.md)）
- **個人情報は持たない。** D1 に残すのは GitHub の ID と名前だけで、email、アバター、GitHub のトークン、IP アドレスは捨てる（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)）
- **画面からホストを外す**と、その人の問題セットもまとめて消え、開いたままの進行の画面も閉じる。元には戻せない。コマンドで外したときの違いは[手順書](../runbooks/host-allowlist.md#外したあとも続くもの)にある

ログインの設定は `auth/create-auth.ts`、確認は `auth/require-host.ts` と `auth/require-admin.ts`、保存するものの決まりは `auth/host-data-policy.ts`、ホストの足し外しは `routes/admin-hosts.ts` と `hosts/repository.ts` にある。

## WebSocket の入口

部屋につなぐ入口は、ホスト用（`/ws/host`）と回答者用（`/ws/play`）の2つ。API の Worker が次の順に確かめ、通ったものだけを部屋の DO へつなぐ。

```mermaid
flowchart TB
  A["画面からの接続"] --> B["自分の画面から来たかを確かめる"]
  B --> C["同じ IP からの接続が多すぎないかを数える"]
  C --> D["部屋の ID の形を確かめる"]
  D -->|回答者| F["部屋の DO"]
  D -->|ホスト| E["ログインと許可リストを確かめる"]
  E --> F
```

- **部屋がない、接続が多すぎるなどの理由は、いったん接続を受け入れてから、番号（close code）で伝えて閉じる。** HTTP のエラーで断ると、ブラウザには理由が見えず、いつまでもつなぎ直してしまう
- よその画面からの接続と、ログインしていないホストは、接続を受け入れずに HTTP のエラーで断る
- **ブラウザの要求は、そのまま DO へ渡さない。** 必要なものだけを入れた新しい要求を作るので、Cookie や偽のヘッダーは DO に届かない
- **ほかのホストの部屋は、ない部屋と同じに見せる。** 持ち主かどうかは、部屋の DO が確かめる

入口は `routes/ws.ts`、受け入れと断り方は `room/connections.ts` にある。

## 進行の操作

クイズは、ホストがボタンを押すたびに1段ずつ進む。

```mermaid
stateDiagram-v2
  direction TB
  state "待機中" as lobby
  state "出題（問題文だけ）" as question
  state "受付中（選択肢が出る）" as accepting
  state "① 正解発表" as revealed
  state "② 最速の人" as fastest
  state "③ 途中経過" as standings
  state "最終ランキング" as final
  [*] --> lobby
  lobby --> question
  question --> accepting
  accepting --> revealed: 締切
  revealed --> fastest
  fastest --> standings
  fastest --> question: 次の問題
  standings --> question: 次の問題
  fastest --> final: 最後の問題
```

- ③ は、ホストが出したいときだけ出す。最後の2問では、結果を最後まで楽しめるように ③ を出せない
- 締切の前なら、同じ問題を出し直せる。部屋は、どの段階からでも終えられる
- 順番に合わない操作は断る。順番は protocol の `room-flow.ts` に1つだけあり、ホストの画面も同じ関数でボタンを出し分ける

操作を受けて状態を書き、全員に配るのは `room/handlers/host-commands.ts`。

## 締切と採点

締め切るのは、ホストがボタンを押したときか、制限時間が過ぎたとき。どちらも同じ処理を通り、採点して得点を保存する。

- **時間切れは、DO のアラーム（決めた時刻に DO を起こす仕組み）で締め切る。** アラームは1分ほど遅れることがある。そこで、回答や進行の操作が届いたときにも、先に締切を過ぎていないかを確かめる
- **締切と採点は、まとめて保存する。** 途中で障害が起きても、「締め切ったのに得点がない」問題は残らない
- **正解は、締切まで部屋の DO の外に出さない。** 正解を読むのは、採点（`room/handlers/close-question.ts`）と、結果を作る `room/results.ts` だけ

点数の決め方は[採点の関数](#採点の関数)にある。

## 結果と送り直し

保存するのは、問題ごとの得点だけ。順位や最速の人は保存せず、配るたびに得点と回答から作り直す。だから、DO が休止や再起動をしても、同じ結果になる。

| 段階                 | ホスト（投影）へ           | 回答者へ                         |
| -------------------- | -------------------------- | -------------------------------- |
| ① 正解発表           | 正解・選んだ人数・コメント | 自分の正誤と得点（本人の分だけ） |
| ②・③・最終ランキング | 全員に同じもの             | 全員に同じもの                   |

つなぎ直した端末には、今の問題のメッセージを、出題から今の段階まで順に送り直す。ふだんと同じメッセージなので、端末は特別な処理なしで今の画面に戻れる。

結果を作るのは `room/results.ts`、送り直しは `room/resend.ts` にある。

## 回答者の参加とつなぎ直し

回答者はログインしない。代わりに、端末が作った「秘密」（ランダムな文字列）で、同じ人だと見分ける（[ADR 0004](../adr/0004-player-identification-and-reconnection.md)）。

```mermaid
sequenceDiagram
  participant P as 回答者の端末
  participant R as 部屋の DO
  Note over P: 秘密を作って保存する
  P->>R: join（名前と秘密）
  R-->>P: 参加できた
  Note over P,R: 回線が切れる
  P->>R: resume（同じ秘密）
  R-->>P: 名前・得点・今の画面
```

- **秘密は、WebSocket の最初のメッセージでだけ送る。** URL やログには残さない。DO が持つのは、秘密から計算したハッシュだけ
- **名乗るまでは何もできない。** `join` か `resume` が通るまで、ほかの操作は断る。10秒のあいだ名乗らなければ閉じる
- **新しい接続を優先する。** 同じ人が別のタブでつなぐと、古いほうを閉じる
- **同じ名前は使えない。** 全角と半角の違いや、見えない文字を足しただけの名前も、同じ名前とみなす

処理は `room/handlers/join.ts` と `room/handlers/resume.ts`、名前の比べ方は `room/normalize-name.ts` にある。

## 部屋の寿命と片づけ

部屋の URL を知っている人は誰でも参加できるので、部屋をいつまでも残さない。ホストが終え忘れても自動で終わり、名前や回答もそのあとで消える。

```mermaid
stateDiagram-v2
  direction TB
  state "開いている部屋" as open
  state "終わった部屋" as ended
  state "ない部屋と同じ" as purged
  [*] --> open
  open --> ended: ホストが終える、または期限が来る
  ended --> purged: しばらくたつ
```

- 終わると、全員の接続を閉じる。片づけると、部屋の DO のデータをすべて消す
- どちらも、DO のアラームで動く。部屋を終える期限だけは、アラームが遅れたときのために、接続やメッセージが届いたときにも確かめる
- DO のアラームは1つしか予定できない。だから `room/alarm.ts` が、回答の締切なども含めて、一番早い時刻を選び直す

日数は `room/lifetime.ts` だけに書いてある。

## 同時に起きる処理の約束

部屋の DO は、1つずつ順に処理する。ただし、`await` で待っているあいだには、ほかの処理が割り込むことがある。だから、**確かめてから書き込むまでのあいだに `await` を書かない**。

| 守ること                                     | 割り込まれると起きること   | コード                    |
| -------------------------------------------- | -------------------------- | ------------------------- |
| 接続の数を数えて、受け入れる                 | 上限を超えてつながる       | `room/connections.ts`     |
| 名前と人数を確かめて、参加者に加える         | 51人目が入る               | `room/handlers/join.ts`   |
| 受付中かを確かめて、回答を1人1回だけ記録する | 締め切ったあとの回答が入る | `room/handlers/answer.ts` |

- 同じ名前と2回目の回答は、データベースの一意制約でも止める
- 秘密のハッシュの計算だけは `await` が要る。そのあとで、接続がまだ開いていて、まだ名乗っていないかを確かめ直す
- 接続の上限は、ホスト用と回答者用で別に数える。回答者用が埋まっても、ホストは進行を続けられる

## 送り続ける接続を切る

つながったあとのメッセージは、API の Worker を通らずに部屋の DO へ届く。[要求の絞り込み](#要求の絞り込み)では数えられないので、部屋の DO が接続ごとに数え、次のどれかに当たれば 4429 `message_violation` で閉じる（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）。

| 届いたもの                           | 閉じるとき           |
| ------------------------------------ | -------------------- |
| 多すぎるメッセージ                   | 10秒に30通を超えたら |
| 長すぎるもの、文字ではないもの       | 1回目                |
| 読めないもの（決まった形に合わない） | 5回目                |

- ボタンの2度押しのように、形は正しいが今は受け付けられない操作は、読めないものには数えない
- 閉じられた端末は、自動ではつなぎ直さない。ページを読み込み直せば、秘密を保存できた端末は戻れる

値と数え方は `room/violations.ts` にある。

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

部屋の DO は、それぞれ小さなデータベース（SQLite）を持つ。表の形は `room/schema.ts` にある。

| 表                | 入っているもの               |
| ----------------- | ---------------------------- |
| `room`            | 持ち主・今の段階・締切の時刻 |
| `questions`       | D1 から写した問題と正解      |
| `participants`    | 回答者の名前と秘密のハッシュ |
| `answers`         | 回答（1人1問1回）            |
| `question_scores` | 締切で確定した得点           |

- **表を変えるときは、`ROOM_MIGRATIONS` の後ろに新しいバージョンを足す。** デプロイ済みのバージョンの SQL は直さない。部屋の DO は、起きたときに足りないバージョンだけを当てる
- **値は `?` で渡す。** SQL の文字列に埋め込まない
- D1 と違い、drizzle は使わない。待たずに（`await` なしで）読み書きできるので、[同時に起きる処理の約束](#同時に起きる処理の約束)を守りやすい

## 採点の関数

`packages/scoring` に、F11・F14・F15 の純粋な関数を置く。部屋の DO は結果を保存して配るだけで、点や順位を自分では計算しない。

- 配点は `config.ts` だけで変える（M2）。`defaultScoring` には F12 の `quickBonus`（1.00秒以内、1.00秒ちょうどを含む、+200点）が入っているので、`maxPointsPerQuestion` と F15 の `remainingMaxPoints` は1問1,200点になる。`quickBonusPoints` は `scoreAnswer` のうちのボーナスの部分。要件定義書の表のボーナスなしの列が要るテストは、`fixtures/score.json` の `configs.withoutQuickBonus` を渡す
- 点と順位のテストの表は `fixtures/score.json` と `fixtures/ranking.json` にあり、TS のテストはそれを読んで回す。採点と同点の扱いは `ws.schema.json` に入らないので、Go で書き直すときも同じ JSON を読み、表を二重に持たない。どの行も `joinOrder` をはっきり書き、`expected` には関数の戻り値をまるごと書く。`configs.default` は `defaultScoring` と同じ値で、ずれたら `defaultScoring` のテストが落ちる。例外の文言のように TS の実装に頼るものだけは、テストに残す
- 経過時間は `normalizeElapsedMs` で1回だけ正規化し、その値を表示・得点・ボーナス・最速の回答に使う（P2）
- `flooredElapsedMs` は、申告の時間と「サーバーから見た経過時間 − `ANSWER_TIME_ALLOWANCE_MS`」の大きいほうを返す純粋な関数で、正規化はしない。時刻は呼ぶ側が読む。正直な端末の時計は配信を受けて選択肢を描いてから動くので、申告はサーバーの経過時間より「下り + 描画 + 上り」のぶん小さい。余裕（1秒）はこの差を吸うための値で、ごまかした端末が縮められる時間の上限でもある。差が1秒を超えた正直な回答は、下限が申告を上回り、記録される時間が長くなることがある（0.01秒単位の切り捨てで変わらないこともある）。根拠は `config.ts` のコメントにある。表は `fixtures/score.json` の `flooredElapsedMs` と `answerTimeAllowanceMs`
- 同点のときの決め方は、要件定義書の[「同点のとき」](../requirements/zubatto-quiz.md#同点のとき)にある。`positionOf` は protocol の `playerPosition` の形から `rankUp` と `hidden` を除いたものを返し、締切の集計がそれを足す
- `packages/protocol` と同じく、`tsconfig.lib.json` がテストでない `src/` を ambient な型なしで確かめる
