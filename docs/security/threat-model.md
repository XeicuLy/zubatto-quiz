# 脅威モデル

ズバクイが何を守り、誰から、どの経路で守るのか。守りをコードとテストのどこで確かめているのか。守らずに受け入れたものは何か。これらを1か所にまとめる。

2026-11-16 に、アプリ全体（`apps/api`、部屋の DO、`apps/web`、`packages/*`、CI/CD、Cloudflare の設定と運用）を攻撃する側の目線で点検した結果（#341）をもとに書いた。点検では、文書に書いた約束（S1〜S3、WebSocket の入口の Origin の確認、許可リストの確かめ直し、テスト用のコードを本番に入れないこと）は守れていた。弱い所は、どの ADR も扱っていない所にあった。

脆弱性を見つけたときの報告の窓口は [SECURITY.md](../../SECURITY.md) にある。

## 守るもの

| もの                                       | なぜ守るか                                                                                                                            | 要件・ADR                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| ホストのセッション                         | 奪われると、そのホストの問題セット（正解を含む）を読み書きでき、部屋を進行できる。管理者のセッションなら、ホストを足し、外せる        | S1、[ADR 0003](../adr/0003-host-identification-and-host-connection.md)、ADR 0013 |
| 回答者の秘密                               | localStorage に置き、つなぎ直しに使う。持ち出されると、その回答者として回答できる                                                     | S4、[ADR 0004](../adr/0004-player-identification-and-reconnection.md)            |
| 締切の前の正解                             | 届けば、開発者ツールで正解を見て答えられる                                                                                            | S2、[ADR 0002](../adr/0002-question-set-storage-and-room-handoff.md)             |
| 部屋 ID                                    | 部屋の URL そのもので、知っていれば誰でも参加できる。推測できず、漏れないことが参加の鍵になる                                         | S3                                                                               |
| ホストの個人情報                           | D1 に持つのは GitHub の ID と login だけ。前からある行も、同じ規則で1回書き換えてそろえる（[host-data.md](../runbooks/host-data.md)） | S5、[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)                    |
| 無料枠（リクエスト・DO・D1・Workers Logs） | 使い切られると、その日の残りは画面も API も止まる。アカウント全体で分け合う                                                           | C1、C4、[stop-and-usage.md](../runbooks/stop-and-usage.md#無料プランの上限)      |

回答者の名前と回答は、自分で入力したものだけを扱う（S5）。公開の場で使うことを前提に、秘密としては扱わない。

## 攻撃者

| 攻撃者                     | できること                                                                                          | 主に狙うもの                                     |
| -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 外の誰でも                 | 公開の URL へ要求を送る。ログインを試す。別のサイトからホストのブラウザに要求を送らせる             | ホストのセッション、部屋 ID の推測、無料枠       |
| 部屋 ID を知る参加者       | 回答者用の入口につなぎ、決まった形のメッセージを何でも送る。何人分でも参加する。開発者ツールを使う  | 締切の前の正解、他人の名前での回答、得点、無料枠 |
| ホスト                     | 自分の問題セットと部屋を操作する。題名・問題文・選択肢を書く                                        | 他のホストの問題セットと部屋                     |
| 外されたホスト             | 外される前の Cookie や、開いたままの WebSocket を持っている                                         | 外されたあとも操作を続けること                   |
| 依存や CI を汚す者         | npm の依存、GitHub Actions の action、ツールの配布物に手を入れる。PR の題名やブランチ名に式を入れる | CI の中のトークン、本番へのデプロイ              |
| 開発者のアカウントを奪う者 | 開発者の GitHub・Cloudflare のアカウントや手元の端末を使う                                          | すべて（本番の承認、secret、D1 の中身）          |

## 経路

| 経路                                  | 入口                                                                                                                                       | 主な攻撃者                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| HTTP API                              | 画面の Worker が `/api/*` を Service binding で API の Worker へ転送する（ADR 0006）                                                       | 外の誰でも、ホスト           |
| ログイン                              | `/api/auth/*`（Better Auth と GitHub の OAuth）                                                                                            | 外の誰でも                   |
| 部屋の WebSocket                      | `/api/rooms/:roomId/ws/host` と `/ws/play`。メッセージは `packages/protocol` の形                                                          | 部屋 ID を知る参加者、ホスト |
| 画面                                  | 画面の Worker が配る静的ファイル。利用者の入力（名前・問題文）を描く                                                                       | 部屋 ID を知る参加者、ホスト |
| 外への問い合わせ                      | ホストを足すときの `api.github.com/users/`                                                                                                 | 外の誰でも（応答の中身）     |
| CI とデプロイ                         | `.github/workflows/`、Dependabot の PR、npm と action とツールの取得、`production` の Environment                                          | 依存や CI を汚す者           |
| ログ                                  | Workers Logs と `wrangler tail`。URL の経路と接続元の IP が残る（[logs.md](../runbooks/logs.md#ログに残るもの残らないもの)）               | 開発者のアカウントを奪う者   |
| Cloudflare と GitHub のダッシュボード | secret、D1、ルールセット、Environment の承認者。画面にしか無い設定は [dashboard-settings.md](../runbooks/dashboard-settings.md) で確かめる | 開発者のアカウントを奪う者   |

## 確かめた守り

どの行にも、守っているファイルと確かめ方を書く。テストがあればテストを指し、なければ、どう確かめたかと日付を書く。

### ホストの認証と HTTP API

| 守り                                                                                                                                                                                                                                                                                                                                                                           | どこで                                                                                                                                                    | 確かめ方                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 許可リストの外の GitHub ユーザーは、`user` の行を書く前に断り、セッションを作る前にも確かめる                                                                                                                                                                                                                                                                                  | [create-auth.ts](../../apps/api/src/auth/create-auth.ts)、[allowlist.ts](../../apps/api/src/auth/allowlist.ts)                                            | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)、[allowlist.test.ts](../../apps/api/src/auth/allowlist.test.ts)                                                                                                                                             |
| 要求のたびに許可リストを確かめ直し、行より前に作られたセッションを通さない（足し直しても古い Cookie は戻らない）                                                                                                                                                                                                                                                               | [require-host.ts](../../apps/api/src/auth/require-host.ts)                                                                                                | [require-host.test.ts](../../apps/api/src/auth/require-host.test.ts)                                                                                                                                                                                                           |
| 管理者だけの経路は、要求のたびに D1 の管理者の印を読む。経路を足したら例を足さないと落ちる                                                                                                                                                                                                                                                                                     | [require-admin.ts](../../apps/api/src/auth/require-admin.ts)、[admin-hosts.ts](../../apps/api/src/routes/admin-hosts.ts)                                  | [require-admin.test.ts](../../apps/api/src/auth/require-admin.test.ts)、[admin-routes.test.ts](../../apps/api/test/admin-routes.test.ts)                                                                                                                                       |
| 状態を変える Cookie の経路は、`csrf()` で別のオリジンからの要求を断る                                                                                                                                                                                                                                                                                                          | [question-sets.ts](../../apps/api/src/routes/question-sets.ts)、[rooms.ts](../../apps/api/src/routes/rooms.ts)                                            | [question-sets.test.ts](../../apps/api/src/routes/question-sets.test.ts)、[rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)                                                                                                                                             |
| 他のホストの問題セットと部屋は、ないものと同じ 404・4404 に見える（S1）                                                                                                                                                                                                                                                                                                        | [repository.ts](../../apps/api/src/question-sets/repository.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                         | [question-sets.test.ts](../../apps/api/src/routes/question-sets.test.ts)、[room-do.test.ts](../../apps/api/src/room/room-do.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                         |
| 1人のホストが持てる問題セットは `MAX_QUESTION_SETS_PER_HOST`（50）個まで。数えるのと作るのを1つの `db.batch` にまとめ、同時に作っても超えない（所見 A6）                                                                                                                                                                                                                       | [repository.ts](../../apps/api/src/question-sets/repository.ts)、[question-set.ts](../../packages/protocol/src/question-set.ts)                           | [repository.test.ts](../../apps/api/src/question-sets/repository.test.ts)、[question-sets.test.ts](../../apps/api/src/routes/question-sets.test.ts)                                                                                                                            |
| 部屋の一覧は D1 を `owner_id` で絞り、部屋の DO の `summary` でも持ち主を確かめる。他のホストの部屋は出さず、その行も消さない（S1、ADR 0018）                                                                                                                                                                                                                                  | [repository.ts](../../apps/api/src/rooms/repository.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                                 | [rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)、[summary.test.ts](../../apps/api/src/room/summary.test.ts)                                                                                                                                                           |
| 1人のホストが同時に持てる部屋は `MAX_ROOMS_PER_HOST`（20）部屋まで。部屋の DO を作る前に断り、行を入れる `db.batch` でも数えるので、同時に作っても超えない。すり抜けてできた DO は、その場で中身を消す（所見 A6、ADR 0018）                                                                                                                                                    | [repository.ts](../../apps/api/src/rooms/repository.ts)、[rooms.ts](../../apps/api/src/routes/rooms.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts) | [repository.test.ts](../../apps/api/src/rooms/repository.test.ts)、[rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)、[discard.test.ts](../../apps/api/src/room/discard.test.ts)                                                                                        |
| 非 GET の要求は、Origin が画面と同じオリジンでなければ、本文の形を問わず（JSON も）ログインより前に断る。`/api/auth/*` も含む。ルートを足しても外れない                                                                                                                                                                                                                        | [guards.ts](../../apps/api/src/http/guards.ts)、[index.ts](../../apps/api/src/index.ts)                                                                   | [guards.test.ts](../../apps/api/src/http/guards.test.ts)、[route-guards.test.ts](../../apps/api/test/route-guards.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                                   |
| 本文の大きさを、ログインと zod・Better Auth の検査より前に止める（問題セットは 256 KiB、ほかは `/api/auth/*` も 4 KiB）。`Content-Length` のない本文も数える                                                                                                                                                                                                                   | [guards.ts](../../apps/api/src/http/guards.ts)                                                                                                            | [guards.test.ts](../../apps/api/src/http/guards.test.ts)、[route-guards.test.ts](../../apps/api/test/route-guards.test.ts)、[body-limit.test.ts](../../apps/api/src/auth/body-limit.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts) |
| API の全応答に `X-Content-Type-Options: nosniff` と `Cache-Control: no-store` を付ける                                                                                                                                                                                                                                                                                         | [guards.ts](../../apps/api/src/http/guards.ts)                                                                                                            | [guards.test.ts](../../apps/api/src/http/guards.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                                                                                                     |
| ログインの開始は IP（`cf-connecting-ip`）ごとに、ホストの書き込みはホストごとに数え、多すぎる分を 429 で断る。ログインの開始は Better Auth に届く前に、ホストの書き込みは経路が D1 に書く前に断る（書き込みは `requireHost` のあと、管理者の経路では `requireAdmin` のあとにも数えるので、断る要求もセッションと許可リストで D1 を読む）。ルートを足しても外れない（ADR 0017） | [throttle.ts](../../apps/api/src/http/throttle.ts)、[index.ts](../../apps/api/src/index.ts)、[wrangler.jsonc](../../apps/api/wrangler.jsonc)              | [throttle.test.ts](../../apps/api/src/http/throttle.test.ts)、[throttle-routes.test.ts](../../apps/api/test/throttle-routes.test.ts)                                                                                                                                           |
| ログインで email・本名・アバター・トークン・IP・User-Agent を保存せず、GitHub に scope も求めない                                                                                                                                                                                                                                                                              | [host-data-policy.ts](../../apps/api/src/auth/host-data-policy.ts)、[create-auth.ts](../../apps/api/src/auth/create-auth.ts)                              | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)、[host-data-policy.test.ts](../../apps/api/src/auth/host-data-policy.test.ts)                                                                                                                               |
| 前からあるホストの行を、ログインと同じ保存の規則から作った SQL で1回書き換える。2回流しても結果は変わらず、値は D1 の中身から SQL に入れない                                                                                                                                                                                                                                   | [scrub-host-data.ts](../../apps/api/scripts/scrub-host-data.ts)、[host-data-policy.ts](../../apps/api/src/auth/host-data-policy.ts)                       | [scrub-host-data.test.ts](../../apps/api/scripts/scrub-host-data.test.ts)                                                                                                                                                                                                      |
| ログイン Cookie は HttpOnly・SameSite=Lax で、7日で切れる                                                                                                                                                                                                                                                                                                                      | [create-auth.ts](../../apps/api/src/auth/create-auth.ts)                                                                                                  | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)                                                                                                                                                                                                             |
| Better Auth の設定を既定に頼らず書く。ログインの開始で D1 に書かず、失敗は Better Auth のエラーの画面ではなくログイン画面へ戻し、アカウントの連携を切る                                                                                                                                                                                                                        | [create-auth.ts](../../apps/api/src/auth/create-auth.ts)                                                                                                  | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)                                                                                                                                                                                                             |
| 外への問い合わせは `https://api.github.com/users/` だけで、名前の形を確かめてから送り、待つ時間を区切り、リダイレクトに従わない                                                                                                                                                                                                                                                | [lookup-user.ts](../../apps/api/src/github/lookup-user.ts)                                                                                                | [lookup-user.test.ts](../../apps/api/src/github/lookup-user.test.ts)                                                                                                                                                                                                           |
| ホストを外すときは、許可リストの行と `user` の行を1つの batch で消す（cascade で account・セッション・問題セットも消える）。管理者の行はどの文でも消えない                                                                                                                                                                                                                     | [repository.ts](../../apps/api/src/hosts/repository.ts)                                                                                                   | [repository.test.ts](../../apps/api/src/hosts/repository.test.ts)                                                                                                                                                                                                              |
| 画面から外すホストの ID は数字だけを受け付け、形の違う値は D1 に問い合わせずに 404 にする                                                                                                                                                                                                                                                                                      | [admin-hosts.ts](../../apps/api/src/routes/admin-hosts.ts)                                                                                                | [admin-hosts.test.ts](../../apps/api/src/routes/admin-hosts.test.ts)                                                                                                                                                                                                           |
| 本番のバンドルに、テスト用のログインと Swagger UI を入れない                                                                                                                                                                                                                                                                                                                   | [e2e-entry.ts](../../apps/api/test/e2e-entry.ts)、[index.ts](../../apps/api/src/index.ts)                                                                 | [production-bundle.test.ts](../../apps/api/test/bundle/production-bundle.test.ts)                                                                                                                                                                                              |

API の全体の守りは [backend.md の「HTTP の守り」](../architecture/backend.md#http-の守り)にある。

### 部屋と WebSocket

| 守り                                                                                                                                                                                                                     | どこで                                                                                                                                                                | 確かめ方                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebSocket の入口は、Cookie を読む前に Origin を確かめる                                                                                                                                                                  | [ws.ts](../../apps/api/src/routes/ws.ts)                                                                                                                              | [ws.test.ts](../../apps/api/src/routes/ws.test.ts)                                                                                                                                                                                                                                                             |
| 部屋への接続は IP ごとに数え、多すぎる分は Cookie を読む前・DO を呼ぶ前に、受け入れてから `connection_limit` で閉じる。1つの会場の NAT から5部屋の回答者とホストが入り、つなぎ直しても通る上限にする（ADR 0017）         | [throttle.ts](../../apps/api/src/http/throttle.ts)、[ws.ts](../../apps/api/src/routes/ws.ts)、[wrangler.jsonc](../../apps/api/wrangler.jsonc)                         | [throttle.test.ts](../../apps/api/src/http/throttle.test.ts)、[throttle-routes.test.ts](../../apps/api/test/throttle-routes.test.ts)、[ratelimits.test.ts](../../tools/docs-check/test/ratelimits.test.ts)                                                                                                     |
| ブラウザの要求を DO へそのまま渡さない。持ち主のヘッダーを自分で付けてもホストにはなれない                                                                                                                               | [connections.ts](../../apps/api/src/room/connections.ts)                                                                                                              | [ws.test.ts](../../apps/api/src/routes/ws.test.ts)                                                                                                                                                                                                                                                             |
| 部屋 ID は `newUniqueId()` の64桁の16進で、推測できない（S3）                                                                                                                                                            | [rooms.ts](../../apps/api/src/routes/rooms.ts)                                                                                                                        | [rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)                                                                                                                                                                                                                                                       |
| 正解と選択肢のコメントは締切まで DO の外に出ない。ホストにも、締切の前は分布を送らない（S2）                                                                                                                             | [send.ts](../../apps/api/src/room/send.ts)、[results.ts](../../apps/api/src/room/results.ts)                                                                          | [close-question.test.ts](../../apps/api/src/room/handlers/close-question.test.ts)、[host-commands.test.ts](../../apps/api/src/room/handlers/host-commands.test.ts)、[resend.test.ts](../../apps/api/src/room/resend.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts) |
| 進行の操作は、ホスト用の入口の接続からだけ、決まった順番で受け付ける                                                                                                                                                     | [host-commands.ts](../../apps/api/src/room/handlers/host-commands.ts)                                                                                                 | [host-commands.test.ts](../../apps/api/src/room/handlers/host-commands.test.ts)                                                                                                                                                                                                                                |
| ホストを画面から外すと、その人の部屋で開いたままのホスト用の接続を 4404 で閉じ、すれ違って届いた接続も断る。閉じたあとの操作は通らない。回答者の接続は切らない。部屋の DO を呼べなければ残る（下の「受け入れたリスク」） | [room-do.ts](../../apps/api/src/room/room-do.ts)、[admin-hosts.ts](../../apps/api/src/routes/admin-hosts.ts)、[repository.ts](../../apps/api/src/hosts/repository.ts) | [close-host-connections.test.ts](../../apps/api/src/room/close-host-connections.test.ts)、[admin-hosts.test.ts](../../apps/api/src/routes/admin-hosts.test.ts)、[repository.test.ts](../../apps/api/src/hosts/repository.test.ts)                                                                              |
| 回答者の秘密は SHA-256 だけを持ち、`timingSafeEqual` で比べる。秘密は応答にもログにも出さない                                                                                                                            | [resume.ts](../../apps/api/src/room/handlers/resume.ts)、[token-hash.ts](../../apps/api/src/room/token-hash.ts)                                                       | [resume.test.ts](../../apps/api/src/room/handlers/resume.test.ts)、[join.test.ts](../../apps/api/src/room/handlers/join.test.ts)                                                                                                                                                                               |
| 回答は接続の attachment の回答者として記録し、1問に1回だけ受け付ける（S4）                                                                                                                                               | [answer.ts](../../apps/api/src/room/handlers/answer.ts)、[schema.ts](../../apps/api/src/room/schema.ts)                                                               | [answer.test.ts](../../apps/api/src/room/handlers/answer.test.ts)、[schema.test.ts](../../apps/api/src/room/schema.test.ts)                                                                                                                                                                                    |
| 回答時間は、受付を始めてから届くまでの時間から通信の余裕（1秒）を引いた値より小さくしない。`0` と申告しても、縮められるのは1秒まで                                                                                       | [score.ts](../../packages/scoring/src/score.ts)、[answer.ts](../../apps/api/src/room/handlers/answer.ts)                                                              | [score.test.ts](../../packages/scoring/src/score.test.ts)、[answer.test.ts](../../apps/api/src/room/handlers/answer.test.ts)                                                                                                                                                                                   |
| 接続は回答者100本・ホスト5本まで。join も resume も送らない接続は10秒で閉じる                                                                                                                                            | [connections.ts](../../apps/api/src/room/connections.ts)、[pending-timeout.ts](../../apps/api/src/room/pending-timeout.ts)                                            | [connections.test.ts](../../apps/api/src/room/connections.test.ts)、[pending-timeout.test.ts](../../apps/api/src/room/pending-timeout.test.ts)                                                                                                                                                                 |
| 1部屋の参加は50名まで。同時に来ても超えない（SC1）                                                                                                                                                                       | [join.ts](../../apps/api/src/room/handlers/join.ts)                                                                                                                   | [join.test.ts](../../apps/api/src/room/handlers/join.test.ts)                                                                                                                                                                                                                                                  |
| 終わらせていない部屋は作ってから3日で終わらせ、終わった部屋の名前・回答・問題は7日で消す。DO が休止しても効く。片づいた部屋は、ない部屋と同じ 4404 に見える（S5）                                                        | [lifetime.ts](../../apps/api/src/room/lifetime.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                                                  | [lifetime.test.ts](../../apps/api/src/room/lifetime.test.ts)                                                                                                                                                                                                                                                   |
| 回答者の名前は、見えない文字（点字の空白を含む）だけのものと、結合文字を重ねすぎたものを断る。名前の検査とかぶりの確認は、同じ見えない文字の集合を除く                                                                   | [client-messages.ts](../../packages/protocol/src/ws/client-messages.ts)、[normalize-name.ts](../../apps/api/src/room/normalize-name.ts)                               | [messages.test.ts](../../packages/protocol/src/ws/messages.test.ts)、[normalize-name.test.ts](../../apps/api/src/room/normalize-name.test.ts)                                                                                                                                                                  |
| 同じ回答者が別の接続でつなぐと、古い接続を閉じる（ADR 0004 の X1）                                                                                                                                                       | [replace-connection.ts](../../apps/api/src/room/replace-connection.ts)                                                                                                | [replace-connection.test.ts](../../apps/api/src/room/replace-connection.test.ts)                                                                                                                                                                                                                               |
| 壊れたメッセージを5回、バイナリか長すぎるフレームを1回、10秒の固定の窓の中で31通目を送った接続を 4429 で閉じる（ADR 0017）                                                                                               | [violations.ts](../../apps/api/src/room/violations.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                                              | [violations.test.ts](../../apps/api/src/room/violations.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                                                                                                                             |

### 画面

| 守り                                                                                                                                                                               | どこで                                                                                       | 確かめ方                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CSP の `script-src 'self'` を付け、`index.html` にインラインのスクリプト・スタイル・イベントハンドラを置かない                                                                     | [\_headers](../../apps/web/public/_headers)、[index.html](../../apps/web/index.html)         | [static-files.test.ts](../../apps/web/test/static-files.test.ts)、[csp.spec.ts](../../e2e/csp.spec.ts)                                                                                                                                    |
| 静的ファイルに `Referrer-Policy: no-referrer`（部屋の URL を Referer に載せない）と、使わない機能を切る `Permissions-Policy` を付ける。画面の Worker はプレビューの URL を出さない | [\_headers](../../apps/web/public/_headers)、[wrangler.jsonc](../../apps/web/wrangler.jsonc) | [static-files.test.ts](../../apps/web/test/static-files.test.ts)                                                                                                                                                                          |
| 利用者の入力（名前・選択肢）を文字のまま描く。`innerHTML` のような API を lint で断る                                                                                              | [.oxlintrc.json](../../.oxlintrc.json)                                                       | [JoinForm.test.tsx](../../apps/web/src/features/player/JoinForm.test.tsx)、[AnswerButtons.test.tsx](../../apps/web/src/features/player/AnswerButtons.test.tsx)、[HostLobby.test.tsx](../../apps/web/src/features/host/HostLobby.test.tsx) |
| 受け取ったメッセージは protocol の `serverMessageSchema` を通し、仕様にない項目を取り除く                                                                                          | [client.ts](../../apps/web/src/realtime/client.ts)                                           | [client.test.ts](../../apps/web/src/realtime/client.test.ts)                                                                                                                                                                              |
| 回答者の秘密は、端末で `crypto.getRandomValues` の32バイトから作り、部屋ごとに保存する                                                                                             | [token-storage.ts](../../apps/web/src/features/player/token-storage.ts)                      | [token-storage.test.ts](../../apps/web/src/features/player/token-storage.test.ts)                                                                                                                                                         |
| 部屋が終わったら（`room_ended` で閉じたら）、どの段階でも回答者の秘密を端末から消す。画面は部屋の中のまま、手元の結果を残す                                                        | [player-room.ts](../../apps/web/src/features/player/player-room.ts)                          | [player-room.test.ts](../../apps/web/src/features/player/player-room.test.ts)                                                                                                                                                             |

詳しくは [frontend.md の「XSS を防ぐ」](../architecture/frontend.md#xss-を防ぐ)と[「静的ファイルのヘッダー」](../architecture/frontend.md#静的ファイルのヘッダー)にある。

### CI とデプロイ

| 守り                                                                                                                                                                                                                                                                                                                                                         | どこで                                                                                                                                                 | 確かめ方                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| main は必須のチェックが通らないとマージできず、管理者も例外にしない                                                                                                                                                                                                                                                                                          | [main-ruleset.json](../runbooks/main-ruleset.json)                                                                                                     | [main-ruleset.test.ts](../../tools/docs-check/test/main-ruleset.test.ts)                                                                                                                                                                                   |
| 自分のほか（App や bot）は、コードオーナーの自分が承認した PR しか main にマージできない。承認のあとにコミットが足されたら、承認を取り消す。例外は自分だけで、自分がマージするときは App や bot の PR も承認を押さずに通るので、差分を読んでからマージする。必須のチェックは自分も飛ばせない（[ADR 0020](../adr/0020-update-pinned-tools-with-renovate.md)） | [main-review-ruleset.json](../runbooks/main-review-ruleset.json)、[CODEOWNERS](../../.github/CODEOWNERS)                                               | 2026-12-27 に GitHub に当てて見た。例外を空にすると、CI が通った PR も承認待ちで止まる。自分を例外に入れると、その PR はマージでき、CI が落ちた PR は止まったまま。承認の取り消しは、設定の値だけを見た                                                    |
| `v*` のタグを作れるのは、release の App だけ                                                                                                                                                                                                                                                                                                                 | [release-tag-ruleset.json](../runbooks/release-tag-ruleset.json)                                                                                       | [release-tag-ruleset.test.ts](../../tools/docs-check/test/release-tag-ruleset.test.ts)                                                                                                                                                                     |
| action を `actions.lock` で固定し、`pnpm install` より前に `--verify` で確かめる                                                                                                                                                                                                                                                                             | [actions.lock](../../.github/workflows/actions.lock)、[ci.yaml](../../.github/workflows/ci.yaml)                                                       | [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)                                                                                                                                                                                     |
| どの workflow も、`run:` に `${{ }}` を埋め込まない。値は `env:` で渡す                                                                                                                                                                                                                                                                                      | [ci.yaml](../../.github/workflows/ci.yaml)、[pr-title.yaml](../../.github/workflows/pr-title.yaml)、[deploy.yaml](../../.github/workflows/deploy.yaml) | [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)                                                                                                                                                                                     |
| `deploy` は、ほかの job が書き込めるキャッシュを読まない。mise 本体の版を固定する                                                                                                                                                                                                                                                                            | [deploy.yaml](../../.github/workflows/deploy.yaml)                                                                                                     | [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)                                                                                                                                                                                     |
| Cloudflare の secret を読むのは、`production` の承認を待つ `deploy` だけ。PR の CI は secret を読まない                                                                                                                                                                                                                                                      | [deploy.yaml](../../.github/workflows/deploy.yaml)                                                                                                     | [deploy-workflow.test.ts](../../tools/docs-check/test/deploy-workflow.test.ts)                                                                                                                                                                             |
| トークンを読む step は wrangler のスクリプトだけを動かし、画面のビルドはトークンを渡さない step で先に行う                                                                                                                                                                                                                                                   | [deploy.yaml](../../.github/workflows/deploy.yaml)、[package.json](../../apps/web/package.json)                                                        | [deploy-workflow.test.ts](../../tools/docs-check/test/deploy-workflow.test.ts)                                                                                                                                                                             |
| E2E の D1 は本番と別の名前にし、binding（`DB`）で指すコマンドに誤って `--env e2e` と `--remote` を付けても、本番の D1 に届かない。本番の名前（`zubakui`）を直接書いたコマンドは防げない                                                                                                                                                                      | [wrangler.jsonc](../../apps/api/wrangler.jsonc)                                                                                                        | [deploy-workflow.test.ts](../../tools/docs-check/test/deploy-workflow.test.ts)                                                                                                                                                                             |
| `GITHUB_TOKEN` に書き込みを渡さない。App の token は `release` job の1つの step にだけ渡す                                                                                                                                                                                                                                                                   | [deploy.yaml](../../.github/workflows/deploy.yaml)                                                                                                     | [release-workflow.test.ts](../../tools/docs-check/test/release-workflow.test.ts)                                                                                                                                                                           |
| npm の依存は完全に固定し、Dependabot は公開から3日（major は7日）たった版だけを PR にする。自動マージしない                                                                                                                                                                                                                                                  | [pnpm-workspace.yaml](../../pnpm-workspace.yaml)、[dependabot.yml](../../.github/dependabot.yml)                                                       | [pnpm-exact-versions.test.ts](../../tools/docs-check/test/pnpm-exact-versions.test.ts)、[dependabot.test.ts](../../tools/docs-check/test/dependabot.test.ts)。自動マージは、どの workflow にも無く、リポジトリの設定でも切ってあることを 2026-12-27 に見た |
| 本番に入る依存の既知の脆弱性を、週に1回 `pnpm audit --prod` で調べる。secrets を読まず、読み取りだけの `GITHUB_TOKEN` を `run:` の step に残さず、`pnpm install` もしない。見ない知らせは理由を書いて1件ずつ除く                                                                                                                                             | [audit.yaml](../../.github/workflows/audit.yaml)、[pnpm-workspace.yaml](../../pnpm-workspace.yaml)                                                     | [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)                                                                                                                                                                                     |
| 開発用の MCP のサーバーは、取ってくるパッケージの版を全桁で決める。`@latest` や git の参照を使わない                                                                                                                                                                                                                                                         | [.mcp.json](../../.mcp.json)                                                                                                                           | [mcp-servers.test.ts](../../tools/docs-check/test/mcp-servers.test.ts)                                                                                                                                                                                     |

## これから入れる守り

どの Issue で入れるかを書く。入れて、効くことを確かめたら、その行を「確かめた守り」の表へ移し、守っているファイルへのリンクと確かめ方を書く。

| 守り                                                         | Issue | 所見 |
| ------------------------------------------------------------ | ----- | ---- |
| dev の依存の既知の脆弱性を調べ、上げるか受け入れるかを決める | #453  | S-09 |

## 受け入れたリスク

守らない、または守り切れないと決めたもの。決めた理由と、見直す合図を書く。

### Workers Free の1日10万リクエストの枠

外の誰でも、要求を送り続ければ、その日の Workers のリクエストの枠（アカウント全体で1日100,000、[stop-and-usage.md](../runbooks/stop-and-usage.md#1日ごとの上限)）を使い切れる。使い切ると、日本時間 9:00 まで画面も API も止まる。

- Worker が断った要求も、1リクエストに数えられる。Worker の前で止めるには、Cloudflare の WAF のレート制限のようにゾーン（自分のドメイン）が要る。ドメインを買わないことは [ADR 0006](../adr/0006-spa-and-api-worker-layout.md) の判断で、これは変えない。どこで何を鍵に絞り、なぜこの枠を受け入れたかは [ADR 0017](../adr/0017-throttle-in-api-worker.md) にある
- API の Worker の絞り込み（[backend.md の「要求の絞り込み」](../architecture/backend.md#要求の絞り込み)）は、D1 や DO の枠が尽きる速さと、ログインの開始を抑えるためのもので、Workers のリクエストの枠は守れない。窓ごとの上限は窓が変わるたびに同じ数を通すので、上限の中で送り続ければ、1つの IP からでも D1 や DO の1日の枠を使い切れる（ADR 0017）。また、Rate Limiting binding は本番の拠点では概算で、上限よりかなり多く通る（#341 のコメント、2026-11-20 に確かめた）。上限は桁を抑えるための値で、ちょうどの回数で止まることはあてにしない
- 開いた WebSocket で送るメッセージは Worker を通らないので、部屋の DO が接続ごとに数えて切る（「部屋と WebSocket」の表）。それでも1本の接続から10秒に30通までは通り、1本で DO の要求の1日の枠の約13%を使える。DO は全体の数を持たないので、多くの接続から少しずつ送られると止められない。接続の本数の上限（1部屋に回答者用100本）と、API の Worker の接続の絞り込みで桁を抑える（ADR 0017）
- 課金はされずに止まるだけ（C4）。枠が速く減っていると気付いたら、[event-abuse.md](../runbooks/event-abuse.md) の手順で使い終わった部屋を終える。尽きたら日本時間 9:00 まで待ち、翌日にやり直す。Worker を消しても、その日の枠は戻らない

見直す合図: 本番で実際に枠が尽きたとき、ドメインを持つことにしたとき、または有料プランに移るとき（ADR 0017）。

### 本番の承認者が自分自身

`production` の Environment の Required reviewers は開発者1人で、デプロイを始める人と承認する人が同じになる（O3、[ADR 0009](../adr/0009-release-versioning-and-tagging.md)）。開発者の GitHub のアカウントを奪われると、承認も通される。

- 運用するのは開発者だけ（O3）で、2人目の承認者はいない。承認は「誤って出さない」ための確認で、アカウントを奪われたときの守りにはならない
- アカウントを奪われることへの守りは、GitHub と Cloudflare のアカウント側の守り（2要素認証など）に頼る。2要素認証などが有効なままかは、年に1回、[dashboard-settings.md](../runbooks/dashboard-settings.md) で確かめる。奪われたときは [incident.md](../runbooks/incident.md#開発者の-github-のアカウントが奪われた) の順に動く

見直す合図: 運用に2人目が加わったとき。

### 名前を変えた複数の参加と、見た目の似た名前

部屋 ID を知っていれば、名前を変えて何人でも参加できる（50名まで）。偽の名前で枠を埋める、選択肢ごとに1人ずつ答えて誰かを必ず正解させる、荒らす名前を投影の画面に出す、ができる。見た目の似た別の文字の名前（キリル文字の「а」とラテン文字の「a」など）も、別の名前として入れる。全角と半角（「ＴＡＲＯ」と「TARO」）は、NFKC で正規化して同じ名前とみなすので入れない。

- 同じ人が別の回答者としてもう一度参加することの防止は、要件の「スコープ外」にしている。回答者はログインしない（S5）ので、人を見分ける手がかりが無い
- 対処は、ホストの操作で行う案を設計する（#363）。案は、ホストが参加者を外す操作と、参加を締め切る操作。外された人が入り直せるか、外した人の点をどう扱うか、締め切ったあとのつなぎ直しを通すかを ADR で決める
- 見えない文字だけの名前と、結合文字を重ねすぎた名前は断る（「部屋と WebSocket」の表）。見た目の似た別の文字（キリル文字の「а」とラテン文字の「a」など）は、正規化で1つにまとめると別の人を断ってしまうので、断らない

見直す合図: #363 の ADR ができたとき（この節をその ADR へのリンクに直す）。

### 回答時間の、通信の余裕の中のごまかし

回答時間は端末が申告する（P2）。サーバーは「受付を始めてから回答が届くまでの時間 − 1秒」を下限にする（「部屋と WebSocket」の表）が、その1秒の中では、申告を小さくごまかせる。

- 受付を始めて1秒以内に届いた回答は、`0` と申告すれば満点になる
- 1秒を超えて届いた回答でも、ごまかせば最大1秒縮められる。正直なら取れない早押しボーナス（1.00秒以内に200点）を取れることがある。たとえば、正直なら 1.50 秒で、受付から 1.60 秒で届く回答は、`0` と申告すると 0.60 秒になり、ボーナスが付く
- 余裕（`ANSWER_TIME_ALLOWANCE_MS`）は、正直な端末の申告とサーバーの経過時間の差（下りの配信・描画・回答の上り）を吸うための値。差が1秒を超えた正直な回答は、下限が申告を上回り、記録される時間が長くなることがある（0.01秒単位の切り捨てで変わらないこともある）。サーバーには、正直な遅れとごまかしを見分ける手がかりが無い。余裕を小さくすると、会場の Wi-Fi が遅いときに、正直な人の時間が長く記録されやすくなる
- 1秒は、P1 が下りの配信に見込む時間。O2 のリハーサルで測った下りは最大 82 ms だった（[o2-rehearsal.md](../rehearsal/o2-rehearsal.md)）
- 縮められるのは1秒までで、`0` を送れば満点と最速が取れる前の形よりも得は小さい。ごまかすには端末のコードを書き換える必要があり、遊ぶのは身内なので、ここまでは受け入れる

見直す合図: 正直な人の時間が下限に直されていると分かったとき（余裕を広げる）、または知らない人も遊ぶ場で使うことになったとき。

### ホストの入力の制御文字

ホストが書く題名・問題文・選択肢には、制御文字や見えない文字を入れられる。投影の画面の表示を崩すことはできる。

- ホストは許可リストで選んだ人で、信頼する。崩しても困るのは、その人自身の部屋
- 文字のまま描くので、制御文字が要素やスクリプトになることはない（「画面」の表）

見直す合図: 知らない人をホストにすることになったとき。

### Trusted Types を使わないこと

CSP の `require-trusted-types-for 'script'` は付けない。

- 違反の報告を受け取る口（`report-to` の送り先）が無い。報告を受けずに本番で強制すると、ライブラリの更新で違反が起きたときに、画面が黙って壊れても気付けない。受け口を作ると、Worker の枠を使い、ログに残すものも増える
- 守りたいもの（HTML として解釈される API に利用者の入力を渡さないこと）は、React が文字として描くことと、oxlint が `innerHTML` のような API を断ることで守っている（「画面」の表）

見直す合図: CSP の違反の報告を受け取る仕組みを作るとき。

### mise のチェックサムの lock を使わないこと

`mise.lock`（ツールの版・取得先・チェックサムを記録するファイル）は置かない。node・pnpm などのツールは `.mise.toml` で版まで固定しているが、同じ版の配布物が差し替えられたときは気付けない。

- `.mise.toml` は Dependabot が上げないので、手で上げている（[operations.md の「Dependabot での更新」](../architecture/operations.md#dependabot-での更新)）。lock を置くと、上げるたびに手元の macOS と CI の Linux の両方の分を作り直す手間が増える
- トークンを扱う `deploy` は、ほかの job が書き込めるキャッシュを読まない（「CI とデプロイ」の表）。lock が守るのは配布元が汚された場合で、そこまでは受け入れる

見直す合図: mise が Dependabot か別の自動の更新で上がるようになったとき、またはツールの配布物が差し替えられた事件が起きたとき。

### API のバンドルのときに、wrangler と esbuild にトークンが届くこと

API の Worker は、トークンを渡した step の `wrangler deploy` の中で、wrangler 自身の esbuild がバンドルする。wrangler か esbuild の配布物が汚れると、トークンを取られる。

- 画面の Worker は、トークンのない step でビルドし、トークンのある step では wrangler がアップロードするだけ（「CI とデプロイ」の表）。API も同じ形にするには、バンドルを別のコマンドに分け、`no_bundle` でアップロードする仕組みを足すことになる。wrangler の中のバンドルの決まり（DO の class の書き出し、`nodejs_compat` の扱い）を自分で写すことになり、写し間違えると本番の Worker が壊れる
- バンドルする依存（Hono・Better Auth など）のコードは、esbuild が読むだけで動かない。トークンのそばで動くのは、デプロイに要る wrangler と esbuild に絞れている
- wrangler の版は完全に固定し、Dependabot の `cloudflare` の組で、公開から日を置いた版だけを上げる（「CI とデプロイ」の表）

見直す合図: wrangler に、ビルドとアップロードを分けるやり方が API の Worker にも用意されたとき、または wrangler や esbuild の配布物が汚された事件が起きたとき。

### ビルドの step から、あとの step を書き換えられること

`deploy` の job の step は、同じ runner のファイルを使う。トークンのないビルドの step で動く Vite のプラグインや依存が、この workflow を狙って汚れていると、あとのトークンのある step が動かすファイルを書き換えて、トークンに届ける。たとえば `node_modules/.bin/wrangler` や、ビルドの出力（`dist/zubakui_web/wrangler.json`、`.wrangler/deploy/config.json`）。

- ビルドを分けて防げるのは、環境変数からトークンを読む、狙いを定めない汚れまで（「CI とデプロイ」の表）。書き換えて届けるには、この workflow の step の並びと wrangler の動き方を知っている必要がある
- `pnpm install` では依存のコードは動かない。pnpm は `allowBuilds` で許したものの外の install スクリプトを動かさず、ここでは1つも許していない（`pnpm-workspace.yaml`、pnpm の文書で 2026-12-04 に確かめた）。トークンの step より前に依存のコードが動くのは、ビルドの step だけ
- 塞ぐには、ビルドを secret のない別の job に移し、出力だけを artifact で渡す形になる。それでもトークンのある job では wrangler を npm から入れるので、「API のバンドルのときに、wrangler と esbuild にトークンが届くこと」は残る。artifact の受け渡しで job と手順が増えるわりに、塞げる範囲が狭いので、今は採らない
- npm の依存は完全に固定し、Dependabot は公開から日を置いた版だけを PR にする（「CI とデプロイ」の表）。汚れた版が出ても、入る前に見つかる時間がある

見直す合図: ビルドの依存が汚された事件が起きたとき、`deploy` の job にトークンを読む step を足すとき、またはビルドを別の job に移しやすくなったとき（wrangler が API の Worker もビルドとアップロードに分けられるようになったときなど）。

### ログに部屋 ID が7日残ること

部屋の URL（`/r/<部屋 ID>`）と WebSocket の経路（`/api/rooms/<部屋 ID>/ws/play`）は、Workers Logs と `wrangler tail` に残る。ログは7日で消える（O1、[logs.md](../runbooks/logs.md#ログに残るもの残らないもの)）。部屋 ID は参加の鍵（S3）なので、ログを見た人は、その部屋が終わるまで参加できる。

- ログを見られるのは開発者だけ。手元に残したファイルは、人に渡したり、どこかに貼ったりしない（logs.md）
- 部屋は、終わらせなくても作ってから3日で終わる（「部屋と WebSocket」の表）。それより古いログの部屋 ID では参加できない
- 部屋 ID は、アプリが足すログの決まったキー（logs.md の `roomId`）にも出してよいものとして扱う。秘密・名前・メッセージの本文とは違い、ログを見られる人が部屋に入れるだけで、回答者になりすますことはできない。手元のファイルや画面に残る負荷試験のボットのログは、部屋を `部屋1` のような名前で書く（S3）

見直す合図: ログを開発者以外も見るようになったとき。

### デプロイのトークンが、ほかのプロジェクトの D1 に届くこと

デプロイの Cloudflare のトークンは、Worker はズバクイの2つだけに絞るが、D1 の権限はアカウント全体にしか付けられない（Cloudflare の文書で 2026-12-20 に確かめた）。漏れると、同じアカウントにある、ほかのプロジェクトの D1 も読み書きされる。2026-12-20 より前に作ったトークンは、Worker もまだ絞っていないので、次の取り替えで絞る（[deploy.md](../runbooks/deploy.md#cloudflare-の-api-トークンを作る)）。

- 塞ぐには、ズバクイ専用の Cloudflare のアカウントに分けることになる。Worker・D1・部屋の DO と URL をすべて作り直すので、今は採らない
- トークンを読めるのは、承認を待つ `deploy` の3つの step だけ（「CI とデプロイ」の表）。期限を1年にし、年に1回取り替える（[secret-rotation.md](../runbooks/secret-rotation.md)）

見直す合図: Cloudflare が D1 を1つずつ選べる権限を出したとき、または同じアカウントに、漏れて困るデータを持つプロジェクトが増えたとき。

### 外したホストのデータが、D1 の Time Travel と部屋の DO に残ること

ホストを外すと、D1 からはその人の `user`・`account`・セッション・問題セットが消える（「ホストの認証と HTTP API」の表）。ただし、次の2か所には残る（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)）。

- D1 の Time Travel に、消した行が7日残る。Time Travel は D1 全体を戻すためのもので、行を選んで消せない
- その人が作った部屋の DO に、部屋を作ったときに写した問題セット（題名・問題文・選択肢・正解）が残る。外部キーの cascade は D1 の中にしか届かない。外すときに部屋の DO を呼んで進行の接続は閉じる（「部屋と WebSocket」の表）が、誤って外したときに戻せるよう、部屋は残す。部屋は寿命に任せ、作ってから遅くとも3日で終わり、終わってから7日で消える（同じ表）。寿命より前に作った部屋は例外で、部屋の DO が起きるまで残る（「寿命の仕組みより前に作った部屋のデータが残ること」）。消したあとも、部屋の DO の PITR で30日は戻せる形で残る

見直す合図: 外したホストの部屋を、寿命を待たずに片づける必要が出たとき。

### 外したホスト・締め出したホストの、開いたままの接続が残ること

画面から外したときは、開いたままの進行の接続も閉じる（「部屋と WebSocket」の表）。許可リストの行やセッションを `wrangler` のコマンドで消したときは、部屋の DO を呼ばないので、その接続は閉じるまで進行の操作を続けられる。画面から外したときも、部屋の DO を呼べなければ、同じように残る。

- D1 のコマンドから部屋の DO を呼ぶ方法が無い。部屋の DO は、進行中に D1 を見ない（P1）
- 画面から外したときに呼べなかった部屋は、数だけを `host_connections_not_closed` として API の Worker のログに残す（[logs.md](../runbooks/logs.md#ログに残るもの残らないもの)）。外すことは済んでいるので、応答は成功のまま。Workers のランタイムが送り直しても届かなかったときに起きる。Workers Free では、1回の要求で部屋の DO などを呼べるのは1,000回までだが、部屋は1人20部屋までなので届かない（「ホストの認証と HTTP API」の表）
- できるのは、開いていた部屋の進行だけ。問題セットなどの HTTP API は次の要求から断り、閉じたあとはつなぎ直せない
- 今すぐ止める方法は手順書にある（[host-allowlist.md の「すぐに止めたいとき」](../runbooks/host-allowlist.md#すぐに止めたいとき)）

見直す合図: 問題セットを残したまま、画面から締め出す操作を足すとき（そこから DO も呼ぶ）。

### 寿命の仕組みより前に作った部屋のデータが残ること

部屋の寿命（#360）より前に作った部屋には、alarm の予定が無い。誰かがその部屋を開く、ホストが一覧を開く、管理者が画面からそのホストを外す、のどれかで部屋の DO が起きたときに予定が入り、そこから片づく。誰も起こさない部屋には、参加者の名前・回答・問題が残り続ける。ホストをコマンドで外したときは DO を呼ばず、一覧の行も消えるので、その人の古い部屋は残りやすい。

- 作ってから3日を過ぎた部屋は、ID を知る人が開いた時点で終わるので、参加できない。古い ID が参加の鍵として使えることは無い
- 寿命のあとに作った部屋でも、alarm が失敗し続けて再試行（6回まで）が尽きると、次に DO が起きるまで同じように残る。起きれば予定し直すので、残るのは誰も開かないあいだだけ
- 部屋の DO の中身を見られるのは、Cloudflare のアカウントに入れる開発者だけ
- すべて片づけるには、Cloudflare の API で部屋の DO の ID を並べ、1つずつ起こすことになる。寿命が入ったあとに作った部屋には要らない1回だけの作業なので、今は行わない

見直す合図: 古い部屋に入った人から、名前や回答を消してほしいと頼まれたとき。

### 終わる前に離れた回答者の秘密が端末に残る

部屋が終わったら回答者の秘密を消す（「画面」の表）が、消せるのは `room_ended` を受け取った端末だけ。終わる前にタブを閉じ、そのあと開き直さなかった人の端末には、鍵 `zubakui:room:<部屋 ID>:token` が残る。共用の端末なら、次に使う人が、どの部屋に入ったかを読める。

- 秘密そのものは、部屋が終わると使えない。部屋の DO は、終わった部屋への `resume` を `room_ended` で閉じ、結果も返さない（[frontend.md の「部屋の終わり」](../architecture/frontend.md#部屋の終わり)）
- 端末の側には、つながらずに部屋の終わりを知る方法が無い。保存した時刻から古い鍵を消すには、保存の形を変え、別の部屋を開いたときに片づける仕組みが要る
- その部屋を開き直せば、`resume` が `room_ended`（終わってから7日で片づいたあとは `room_not_found`）で閉じられ、そのときに消える

見直す合図: 共用の端末で遊ぶ場面が増えたとき。部屋は作ってから3日で終わるので、保存した時刻を一緒に持てば、それより古い鍵は開き直さなくても消せる。

## この文書の直し方

- 守りを足したら、「確かめた守り」の表に「守り｜どこで｜確かめ方」の3列で1行足す。テストを足すかは[テストを書く基準](../architecture/testing.md#テストを書く基準)で決め、足さなければ、どう確かめたかと日付を書く。まだ確かめていない守りは、この表に書かない
- 守っているファイルやテストを移したり、名前を変えたりしたら、この表のリンクも直す
- 「これから入れる守り」が入り、効くことを確かめたら、その行を「確かめた守り」へ移す
- リスクを受け入れると決めたら、理由と見直す合図を書く。要件を変える決定なら、[要件定義書](../requirements/zubatto-quiz.md)も同じ変更で直す
