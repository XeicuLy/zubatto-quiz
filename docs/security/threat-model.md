# 脅威モデル

ズバクイが、何を、誰から、どう守っているかをまとめる。守らないと決めたものと、その理由も書く。

```mermaid
flowchart TB
  A["外の誰でも"] --> U["公開の URL"]
  P["部屋に入れる人"] --> W["部屋の接続"]
  X["依存や CI を汚す者"] --> C["CI とデプロイ"]
  U --> H["ホストのセッションと<br/>無料枠"]
  W --> Q["締切の前の正解と<br/>他人の名前での回答"]
  C --> T["本番と、そのトークン"]
```

図は、主な3つの道だけ。すべての攻撃者と経路は、下の表にある。

- **回答者はログインしない。** だから、部屋の ID を知っていることが、参加の鍵になる
- **遊ぶのは身内。** 手間のわりに守れるものが小さいときは、理由を書いて受け入れる

守りの仕組みは [backend.md](../architecture/backend.md)・[frontend.md](../architecture/frontend.md)・[operations.md](../architecture/operations.md) に、脆弱性の報告の窓口は [SECURITY.md](../../SECURITY.md) にある。

## 守るもの

| もの               | なぜ守るか                                                                                               | 決めたところ                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| ホストのセッション | 奪われると、問題セット（正解を含む）を読み書きされ、部屋を進行される。管理者なら、ホストを足し外しされる | [ADR 0003](../adr/0003-host-identification-and-host-connection.md)  |
| 回答者の秘密       | つなぎ直しに使う、端末に置いた値。持ち出されると、その人として回答される                                 | [ADR 0004](../adr/0004-player-identification-and-reconnection.md)   |
| 締切の前の正解     | 端末に届くと、開発者ツールで見て答えられる                                                               | [ADR 0002](../adr/0002-question-set-storage-and-room-handoff.md)    |
| 部屋 ID            | 知っていれば、誰でも参加できる                                                                           | [ADR 0004](../adr/0004-player-identification-and-reconnection.md)   |
| ホストの個人情報   | D1 に持つのは、GitHub の ID とログイン名だけにする                                                       | [ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)           |
| 無料枠             | 使い切られると、その日の残りは画面も API も止まる                                                        | [stop-and-usage.md](../runbooks/stop-and-usage.md#無料プランの上限) |

回答者の名前と回答は、その場で見せ合うものなので、秘密としては扱わない。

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
| HTTP API                              | 画面の Worker が `/api/*` を Service binding で API の Worker へ転送する                                                                   | 外の誰でも、ホスト           |
| ログイン                              | `/api/auth/*`（Better Auth と GitHub の OAuth）                                                                                            | 外の誰でも                   |
| 部屋の WebSocket                      | `/api/rooms/:roomId/ws/host` と `/ws/play`。メッセージは `packages/protocol` の形                                                          | 部屋 ID を知る参加者、ホスト |
| 画面                                  | 画面の Worker が配る静的ファイル。利用者の入力（名前・問題文）を描く                                                                       | 部屋 ID を知る参加者、ホスト |
| 外への問い合わせ                      | ホストを足すときの `api.github.com/users/`                                                                                                 | 外の誰でも（応答の中身）     |
| CI とデプロイ                         | `.github/workflows/`、Dependabot と Renovate の PR、npm と action とツールの取得、`production` の Environment                              | 依存や CI を汚す者           |
| ログ                                  | Workers Logs と `wrangler tail`。URL の経路と接続元の IP が残る（[logs.md](../runbooks/logs.md#ログに残るもの残らないもの)）               | 開発者のアカウントを奪う者   |
| Cloudflare と GitHub のダッシュボード | secret、D1、ルールセット、Environment の承認者。画面にしか無い設定は [dashboard-settings.md](../runbooks/dashboard-settings.md) で確かめる | 開発者のアカウントを奪う者   |

## 確かめた守り

どの行にも、守っているファイルと確かめ方を書く。テストがあればテストを指し、なければ、どう確かめたかと日付を書く。

### ホストの認証と HTTP API

| 守り                                                                                                                            | どこで                                                                                                                                                    | 確かめ方                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 許可リストの外の GitHub ユーザーは、`user` の行を書く前に断り、セッションを作る前にも確かめる                                   | [create-auth.ts](../../apps/api/src/auth/create-auth.ts)、[allowlist.ts](../../apps/api/src/auth/allowlist.ts)                                            | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)、[allowlist.test.ts](../../apps/api/src/auth/allowlist.test.ts)                                                                                                                                             |
| 要求のたびに許可リストを確かめ直し、行より前に作られたセッションを通さない（足し直しても古い Cookie は戻らない）                | [require-host.ts](../../apps/api/src/auth/require-host.ts)                                                                                                | [require-host.test.ts](../../apps/api/src/auth/require-host.test.ts)                                                                                                                                                                                                           |
| 管理者だけの経路は、要求のたびに D1 の管理者の印を読む。経路を足したら例を足さないと落ちる                                      | [require-admin.ts](../../apps/api/src/auth/require-admin.ts)、[admin-hosts.ts](../../apps/api/src/routes/admin-hosts.ts)                                  | [require-admin.test.ts](../../apps/api/src/auth/require-admin.test.ts)、[admin-routes.test.ts](../../apps/api/test/admin-routes.test.ts)                                                                                                                                       |
| 状態を変える Cookie の経路は、`csrf()` で別のオリジンからの要求を断る                                                           | [question-sets.ts](../../apps/api/src/routes/question-sets.ts)、[rooms.ts](../../apps/api/src/routes/rooms.ts)                                            | [question-sets.test.ts](../../apps/api/src/routes/question-sets.test.ts)、[rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)                                                                                                                                             |
| ほかのホストの問題セットと部屋は、ないものと同じ 404・4404 に見える                                                             | [repository.ts](../../apps/api/src/question-sets/repository.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                         | [question-sets.test.ts](../../apps/api/src/routes/question-sets.test.ts)、[room-do.test.ts](../../apps/api/src/room/room-do.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                         |
| 1人のホストが持てる問題セットの数に上限があり、同時に作っても超えない                                                           | [repository.ts](../../apps/api/src/question-sets/repository.ts)、[question-set.ts](../../packages/protocol/src/question-set.ts)                           | [repository.test.ts](../../apps/api/src/question-sets/repository.test.ts)、[question-sets.test.ts](../../apps/api/src/routes/question-sets.test.ts)                                                                                                                            |
| 部屋の一覧には、自分の部屋だけが出る。ほかのホストの部屋は、行も消さない                                                        | [repository.ts](../../apps/api/src/rooms/repository.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                                 | [rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)、[summary.test.ts](../../apps/api/src/room/summary.test.ts)                                                                                                                                                           |
| 1人のホストが同時に持てる部屋の数に上限があり、同時に作っても超えない                                                           | [repository.ts](../../apps/api/src/rooms/repository.ts)、[rooms.ts](../../apps/api/src/routes/rooms.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts) | [repository.test.ts](../../apps/api/src/rooms/repository.test.ts)、[rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)、[discard.test.ts](../../apps/api/src/room/discard.test.ts)                                                                                        |
| 書き込みの要求は、画面と同じオリジンからでなければ、ログインを見る前に断る。経路を足しても外れない                              | [guards.ts](../../apps/api/src/http/guards.ts)、[index.ts](../../apps/api/src/index.ts)                                                                   | [guards.test.ts](../../apps/api/src/http/guards.test.ts)、[route-guards.test.ts](../../apps/api/test/route-guards.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                                   |
| 大きすぎる本文は、ログインや中身を見る前に断る                                                                                  | [guards.ts](../../apps/api/src/http/guards.ts)                                                                                                            | [guards.test.ts](../../apps/api/src/http/guards.test.ts)、[route-guards.test.ts](../../apps/api/test/route-guards.test.ts)、[body-limit.test.ts](../../apps/api/src/auth/body-limit.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts) |
| API の全応答に `X-Content-Type-Options: nosniff` と `Cache-Control: no-store` を付ける                                          | [guards.ts](../../apps/api/src/http/guards.ts)                                                                                                            | [guards.test.ts](../../apps/api/src/http/guards.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                                                                                                     |
| ログインの開始は IP アドレスごと、ホストの書き込みはホストごとに数え、多すぎる分を断る。経路を足しても外れない                  | [throttle.ts](../../apps/api/src/http/throttle.ts)、[index.ts](../../apps/api/src/index.ts)、[wrangler.jsonc](../../apps/api/wrangler.jsonc)              | [throttle.test.ts](../../apps/api/src/http/throttle.test.ts)、[throttle-routes.test.ts](../../apps/api/test/throttle-routes.test.ts)                                                                                                                                           |
| ログインで、メールアドレス・本名・アバター・トークン・IP アドレスを保存しない                                                   | [host-data-policy.ts](../../apps/api/src/auth/host-data-policy.ts)、[create-auth.ts](../../apps/api/src/auth/create-auth.ts)                              | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)、[host-data-policy.test.ts](../../apps/api/src/auth/host-data-policy.test.ts)                                                                                                                               |
| 前からあるホストの行も、ログインと同じ保存の規則に書き換える                                                                    | [scrub-host-data.ts](../../apps/api/scripts/scrub-host-data.ts)、[host-data-policy.ts](../../apps/api/src/auth/host-data-policy.ts)                       | [scrub-host-data.test.ts](../../apps/api/scripts/scrub-host-data.test.ts)                                                                                                                                                                                                      |
| ログイン Cookie は HttpOnly・SameSite=Lax で、7日で切れる                                                                       | [create-auth.ts](../../apps/api/src/auth/create-auth.ts)                                                                                                  | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)                                                                                                                                                                                                             |
| Better Auth の設定を、既定に頼らずに書く                                                                                        | [create-auth.ts](../../apps/api/src/auth/create-auth.ts)                                                                                                  | [create-auth.test.ts](../../apps/api/src/auth/create-auth.test.ts)                                                                                                                                                                                                             |
| 外への問い合わせは `https://api.github.com/users/` だけで、名前の形を確かめてから送り、待つ時間を区切り、リダイレクトに従わない | [lookup-user.ts](../../apps/api/src/github/lookup-user.ts)                                                                                                | [lookup-user.test.ts](../../apps/api/src/github/lookup-user.test.ts)                                                                                                                                                                                                           |
| ホストを画面から外すと、その人のセッションと問題セットも一緒に消える。管理者は、画面からは消せない                              | [repository.ts](../../apps/api/src/hosts/repository.ts)                                                                                                   | [repository.test.ts](../../apps/api/src/hosts/repository.test.ts)                                                                                                                                                                                                              |
| 外すホストの ID は数字だけを受け付け、ほかの形は D1 に問い合わせずに断る                                                        | [admin-hosts.ts](../../apps/api/src/routes/admin-hosts.ts)                                                                                                | [admin-hosts.test.ts](../../apps/api/src/routes/admin-hosts.test.ts)                                                                                                                                                                                                           |
| 本番のバンドルに、テスト用のログインと Swagger UI を入れない                                                                    | [e2e-entry.ts](../../apps/api/test/e2e-entry.ts)、[index.ts](../../apps/api/src/index.ts)                                                                 | [production-bundle.test.ts](../../apps/api/test/bundle/production-bundle.test.ts)                                                                                                                                                                                              |

詳しくは [backend.md の「HTTP の守り」](../architecture/backend.md#http-の守り)にある。

### 部屋と WebSocket

| 守り                                                                                                                                                                | どこで                                                                                                                                                                | 確かめ方                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebSocket の入口は、Cookie を読む前に Origin を確かめる                                                                                                             | [ws.ts](../../apps/api/src/routes/ws.ts)                                                                                                                              | [ws.test.ts](../../apps/api/src/routes/ws.test.ts)                                                                                                                                                                                                                                                             |
| 部屋への接続は IP アドレスごとに数え、多すぎる分を断る。1つの会場から全員が入れる上限にする                                                                         | [throttle.ts](../../apps/api/src/http/throttle.ts)、[ws.ts](../../apps/api/src/routes/ws.ts)、[wrangler.jsonc](../../apps/api/wrangler.jsonc)                         | [throttle.test.ts](../../apps/api/src/http/throttle.test.ts)、[throttle-routes.test.ts](../../apps/api/test/throttle-routes.test.ts)、[ratelimits.test.ts](../../tools/docs-check/test/ratelimits.test.ts)                                                                                                     |
| ブラウザの要求を、部屋の Durable Object（DO）へそのまま渡さない。ヘッダーを偽ってもホストにはなれない                                                               | [connections.ts](../../apps/api/src/room/connections.ts)                                                                                                              | [ws.test.ts](../../apps/api/src/routes/ws.test.ts)                                                                                                                                                                                                                                                             |
| 部屋 ID は長い乱数で、推測できない                                                                                                                                  | [rooms.ts](../../apps/api/src/routes/rooms.ts)                                                                                                                        | [rooms.test.ts](../../apps/api/src/routes/rooms.test.ts)                                                                                                                                                                                                                                                       |
| 正解と選択肢のコメントは、締切まで、ホストにも回答者にも送らない                                                                                                    | [send.ts](../../apps/api/src/room/send.ts)、[results.ts](../../apps/api/src/room/results.ts)                                                                          | [close-question.test.ts](../../apps/api/src/room/handlers/close-question.test.ts)、[host-commands.test.ts](../../apps/api/src/room/handlers/host-commands.test.ts)、[resend.test.ts](../../apps/api/src/room/resend.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts) |
| 進行の操作は、ホスト用の入口の接続からだけ、決まった順番で受け付ける                                                                                                | [host-commands.ts](../../apps/api/src/room/handlers/host-commands.ts)                                                                                                 | [host-commands.test.ts](../../apps/api/src/room/handlers/host-commands.test.ts)                                                                                                                                                                                                                                |
| ホストを画面から外すと、開いたままの進行の接続も閉じる。回答者の接続は切らない。[閉じられないこともある](#外したホスト締め出したホストの開いたままの接続が残ること) | [room-do.ts](../../apps/api/src/room/room-do.ts)、[admin-hosts.ts](../../apps/api/src/routes/admin-hosts.ts)、[repository.ts](../../apps/api/src/hosts/repository.ts) | [close-host-connections.test.ts](../../apps/api/src/room/close-host-connections.test.ts)、[admin-hosts.test.ts](../../apps/api/src/routes/admin-hosts.test.ts)、[repository.test.ts](../../apps/api/src/hosts/repository.test.ts)                                                                              |
| 回答者の秘密は、元に戻せない形（ハッシュ）だけを持ち、応答にもログにも出さない                                                                                      | [resume.ts](../../apps/api/src/room/handlers/resume.ts)、[token-hash.ts](../../apps/api/src/room/token-hash.ts)                                                       | [resume.test.ts](../../apps/api/src/room/handlers/resume.test.ts)、[join.test.ts](../../apps/api/src/room/handlers/join.test.ts)                                                                                                                                                                               |
| 回答は、接続を開いた人のものとして記録し、1問に1回だけ受け付ける                                                                                                    | [answer.ts](../../apps/api/src/room/handlers/answer.ts)、[schema.ts](../../apps/api/src/room/schema.ts)                                                               | [answer.test.ts](../../apps/api/src/room/handlers/answer.test.ts)、[schema.test.ts](../../apps/api/src/room/schema.test.ts)                                                                                                                                                                                    |
| 回答時間を短く偽っても、縮められるのは1秒までにする                                                                                                                 | [score.ts](../../packages/scoring/src/score.ts)、[answer.ts](../../apps/api/src/room/handlers/answer.ts)                                                              | [score.test.ts](../../packages/scoring/src/score.test.ts)、[answer.test.ts](../../apps/api/src/room/handlers/answer.test.ts)                                                                                                                                                                                   |
| 1部屋の接続の数に上限があり、名乗らない接続は閉じる                                                                                                                 | [connections.ts](../../apps/api/src/room/connections.ts)、[pending-timeout.ts](../../apps/api/src/room/pending-timeout.ts)                                            | [connections.test.ts](../../apps/api/src/room/connections.test.ts)、[pending-timeout.test.ts](../../apps/api/src/room/pending-timeout.test.ts)                                                                                                                                                                 |
| 1部屋の参加は50名まで。同時に来ても超えない                                                                                                                         | [join.ts](../../apps/api/src/room/handlers/join.ts)                                                                                                                   | [join.test.ts](../../apps/api/src/room/handlers/join.test.ts)                                                                                                                                                                                                                                                  |
| 開いたままの部屋は3日で終わり、名前・回答・問題は、終わってから7日で消える                                                                                          | [lifetime.ts](../../apps/api/src/room/lifetime.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                                                  | [lifetime.test.ts](../../apps/api/src/room/lifetime.test.ts)                                                                                                                                                                                                                                                   |
| 見えない文字だけの名前と、濁点のように重ねる文字（結合文字）を重ねすぎた名前を断る                                                                                  | [client-messages.ts](../../packages/protocol/src/ws/client-messages.ts)、[normalize-name.ts](../../apps/api/src/room/normalize-name.ts)                               | [messages.test.ts](../../packages/protocol/src/ws/messages.test.ts)、[normalize-name.test.ts](../../apps/api/src/room/normalize-name.test.ts)                                                                                                                                                                  |
| 同じ回答者が別の接続でつなぐと、古い接続を閉じる                                                                                                                    | [replace-connection.ts](../../apps/api/src/room/replace-connection.ts)                                                                                                | [replace-connection.test.ts](../../apps/api/src/room/replace-connection.test.ts)                                                                                                                                                                                                                               |
| 壊れたメッセージや、多すぎるメッセージを送る接続を閉じる                                                                                                            | [violations.ts](../../apps/api/src/room/violations.ts)、[room-do.ts](../../apps/api/src/room/room-do.ts)                                                              | [violations.test.ts](../../apps/api/src/room/violations.test.ts)、[security.contract.test.ts](../../tools/contract/test/security.contract.test.ts)                                                                                                                                                             |

### 画面

| 守り                                                                                                 | どこで                                                                                       | 確かめ方                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ほかから来たスクリプトを、ブラウザに動かさせない（CSP の `script-src 'self'`）                       | [\_headers](../../apps/web/public/_headers)、[index.html](../../apps/web/index.html)         | [static-files.test.ts](../../apps/web/test/static-files.test.ts)、[csp.spec.ts](../../e2e/csp.spec.ts)                                                                                                                                    |
| 部屋の URL を、リンク先のサイトに伝えない。使わないブラウザの機能を切り、プレビューの URL も出さない | [\_headers](../../apps/web/public/_headers)、[wrangler.jsonc](../../apps/web/wrangler.jsonc) | [static-files.test.ts](../../apps/web/test/static-files.test.ts)                                                                                                                                                                          |
| 利用者の入力を文字のまま描く。`innerHTML` のような API は lint で断る                                | [.oxlintrc.json](../../.oxlintrc.json)                                                       | [JoinForm.test.tsx](../../apps/web/src/features/player/JoinForm.test.tsx)、[AnswerButtons.test.tsx](../../apps/web/src/features/player/AnswerButtons.test.tsx)、[HostLobby.test.tsx](../../apps/web/src/features/host/HostLobby.test.tsx) |
| 受け取ったメッセージは形を確かめ、仕様にない項目を取り除く                                           | [client.ts](../../apps/web/src/realtime/client.ts)                                           | [client.test.ts](../../apps/web/src/realtime/client.test.ts)                                                                                                                                                                              |
| 回答者の秘密は、推測できない乱数から作り、部屋ごとに分ける                                           | [token-storage.ts](../../apps/web/src/features/player/token-storage.ts)                      | [token-storage.test.ts](../../apps/web/src/features/player/token-storage.test.ts)                                                                                                                                                         |
| 部屋が終わったら、回答者の秘密を端末から消す                                                         | [player-room.ts](../../apps/web/src/features/player/player-room.ts)                          | [player-room.test.ts](../../apps/web/src/features/player/player-room.test.ts)                                                                                                                                                             |

詳しくは [frontend.md の「XSS を防ぐ」](../architecture/frontend.md#xss-を防ぐ)と[「静的ファイルのヘッダー」](../architecture/frontend.md#静的ファイルのヘッダー)にある。

### CI とデプロイ

| 守り                                                                                                                                                                                                                                                                                               | どこで                                                                                                                                                 | 確かめ方                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| main は必須のチェックが通らないとマージできず、管理者も例外にしない                                                                                                                                                                                                                                | [main-ruleset.json](../runbooks/main-ruleset.json)                                                                                                     | [main-ruleset.test.ts](../../tools/docs-check/test/main-ruleset.test.ts)                                                                                                                                                                                                                             |
| App やボットが作った PR は、自分が承認しないと、自分のほかはマージできない。承認のあとにコミットが足されたら、承認を取り消す。自分がマージするときは承認なしでも通るので、差分を読んでからマージする。自分が作った PR には効かない（[ADR 0020](../adr/0020-update-pinned-tools-with-renovate.md)） | [main-review-ruleset.json](../runbooks/main-review-ruleset.json)、[CODEOWNERS](../../.github/CODEOWNERS)                                               | 2026-12-27 に GitHub に当てて見た。例外を空にすると、CI が通っていて承認のない App の PR が止まる。自分を例外に入れると、その PR はマージでき、CI が落ちた PR は止まったまま。承認の取り消しは、設定の値だけを見た                                                                                   |
| `v*` のタグを作れるのは、release の App だけ                                                                                                                                                                                                                                                       | [release-tag-ruleset.json](../runbooks/release-tag-ruleset.json)                                                                                       | [release-tag-ruleset.test.ts](../../tools/docs-check/test/release-tag-ruleset.test.ts)                                                                                                                                                                                                               |
| action を `actions.lock` で固定し、`pnpm install` より前に `--verify` で確かめる                                                                                                                                                                                                                   | [actions.lock](../../.github/workflows/actions.lock)、[ci.yaml](../../.github/workflows/ci.yaml)                                                       | [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)                                                                                                                                                                                                                               |
| どの workflow も、`run:` に `${{ }}` を埋め込まない。値は `env:` で渡す                                                                                                                                                                                                                            | [ci.yaml](../../.github/workflows/ci.yaml)、[pr-title.yaml](../../.github/workflows/pr-title.yaml)、[deploy.yaml](../../.github/workflows/deploy.yaml) | [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)                                                                                                                                                                                                                               |
| `deploy` は、ほかの job が書き込めるキャッシュを読まない。mise 本体の版を固定する                                                                                                                                                                                                                  | [deploy.yaml](../../.github/workflows/deploy.yaml)                                                                                                     | [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)                                                                                                                                                                                                                               |
| Cloudflare の secret を読むのは、`production` の承認を待つ `deploy` だけ。PR の CI は secret を読まない                                                                                                                                                                                            | [deploy.yaml](../../.github/workflows/deploy.yaml)                                                                                                     | [deploy-workflow.test.ts](../../tools/docs-check/test/deploy-workflow.test.ts)                                                                                                                                                                                                                       |
| トークンを読む step は wrangler のスクリプトだけを動かし、画面のビルドはトークンを渡さない step で先に行う                                                                                                                                                                                         | [deploy.yaml](../../.github/workflows/deploy.yaml)、[package.json](../../apps/web/package.json)                                                        | [deploy-workflow.test.ts](../../tools/docs-check/test/deploy-workflow.test.ts)                                                                                                                                                                                                                       |
| E2E の D1 は本番と別の名前にし、`--env e2e` のコマンドに `--remote` を付け間違えても、本番の D1 に届かないようにする。本番の名前を直接書いたコマンドは防げない                                                                                                                                     | [wrangler.jsonc](../../apps/api/wrangler.jsonc)                                                                                                        | [deploy-workflow.test.ts](../../tools/docs-check/test/deploy-workflow.test.ts)                                                                                                                                                                                                                       |
| `GITHUB_TOKEN` に書き込みを渡さない。App の token は `release` job の1つの step にだけ渡す                                                                                                                                                                                                         | [deploy.yaml](../../.github/workflows/deploy.yaml)                                                                                                     | [release-workflow.test.ts](../../tools/docs-check/test/release-workflow.test.ts)                                                                                                                                                                                                                     |
| npm の依存は完全に固定し、Dependabot は公開から3日（major は7日）たった版だけを PR にする。自動マージしない                                                                                                                                                                                        | [pnpm-workspace.yaml](../../pnpm-workspace.yaml)、[dependabot.yml](../../.github/dependabot.yml)                                                       | pnpm の公開待ち期間を弱めないことは [pnpm-workspace.test.ts](../../tools/docs-check/test/pnpm-workspace.test.ts)。固定は全部の `package.json` を、待つ日数は `dependabot.yml` の値を 2026-12-27 に見た。自動マージは、どの workflow にも無く、リポジトリの設定でも切ってあることを 2026-12-27 に見た |
| node や pnpm などの道具と mise 本体も固定し、Renovate は公開から3日たったバージョンだけを PR にする。自動マージしない。脆弱性の警告から、3日待たずに作る PR も切る                                                                                                                                 | [.mise.toml](../../.mise.toml)、[renovate.json](../../.github/renovate.json)                                                                           | 2026-12-28 に、Renovate を手元で動かして見た。公開から2日の mise は選ばず、3日を過ぎたものを選んだ。`uses:` と npm は対象に入らなかった。脆弱性の警告を切る値は、設定だけを見た                                                                                                                      |
| 本番に入る依存の、知られた脆弱性を週に1回調べる。この job には秘密を渡さず、`GITHUB_TOKEN` も残さず、依存も入れない                                                                                                                                                                                | [audit.yaml](../../.github/workflows/audit.yaml)、[pnpm-workspace.yaml](../../pnpm-workspace.yaml)                                                     | secrets と `GITHUB_TOKEN` は [ci-workflow.test.ts](../../tools/docs-check/test/ci-workflow.test.ts)。動かす間隔とコマンド、`pnpm install` をしないことは、`audit.yaml` を 2026-12-27 に見た                                                                                                          |
| 開発用の MCP のサーバーは、バージョンを固定する                                                                                                                                                                                                                                                    | [.mcp.json](../../.mcp.json)                                                                                                                           | [mcp-servers.test.ts](../../tools/docs-check/test/mcp-servers.test.ts)                                                                                                                                                                                                                               |

## これから入れる守り

どの Issue で入れるかを書く。入れて、効くことを確かめたら、その行を「確かめた守り」の表へ移し、守っているファイルへのリンクと確かめ方を書く。

| 守り                                                         | Issue |
| ------------------------------------------------------------ | ----- |
| dev の依存の既知の脆弱性を調べ、上げるか受け入れるかを決める | #453  |

## 受け入れたリスク

守らない、または守り切れないと決めたもの。見直す合図に当てはまったら、決め直す。

### Workers Free の1日10万リクエストの枠

誰でも、要求を送り続ければ、アカウント全体の1日の枠を使い切れる。使い切ると、日本時間 9:00 まで画面も API も止まる。

- **受け入れる理由:** Worker が断った要求も1回に数えられるので、Worker の中では守れない。手前で止めるには自分のドメインが要るが、買わないと決めた（[ADR 0006](../adr/0006-spa-and-api-worker-layout.md)）。止まるだけで、お金はかからない
- **絞り込みでも守り切れない。** 上限の中で送り続ければ、D1 や部屋の DO の1日の枠も使い切れる。絞り込みは、枠が減る速さを抑えるためのもの（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）
- **起きたとき:** [event-abuse.md](../runbooks/event-abuse.md) の手順で動く
- **見直す合図:** 本番で枠が尽きたとき、ドメインを持つとき、有料プランに移るとき

### 本番の承認者が自分自身

デプロイを始める人と承認する人が同じなので、開発者の GitHub のアカウントを奪われると、承認も通される。

- **受け入れる理由:** 運用する人が1人しかいない（[ADR 0009](../adr/0009-release-versioning-and-tagging.md)）。承認は、誤って出さないための確認になる
- **代わりの守り:** 2要素認証など、アカウントの側の守りに頼る。年に1回、[dashboard-settings.md](../runbooks/dashboard-settings.md) で確かめる。奪われたときは [incident.md](../runbooks/incident.md#開発者の-github-のアカウントが奪われた) の順に動く
- **見直す合図:** 運用に2人目が加わったとき

### 名前を変えた複数の参加と、見た目の似た名前

部屋 ID を知っていれば、名前を変えて何人分でも参加できる。枠を埋める、選択肢ごとに1人ずつ答える、荒らす名前を投影に出す、ができる。見た目の似た別の文字の名前も使える。

- **受け入れる理由:** 回答者はログインしないので、同じ人かを見分けられない。似た文字を同じとみなすと、別の人の名前まで断ってしまう
- **見直す合図:** ホストが参加者を外す、または参加を締め切る操作の設計（#363）ができたとき

### 回答時間の、通信の余裕の中のごまかし

回答時間は端末が申告する。サーバーは届いた時刻と比べて1秒までのずれを許すので、その中では短く偽れる。1秒以内に届いた回答なら、0秒と偽って満点を取れる。

- **受け入れる理由:** サーバーには、通信の遅れとごまかしを見分ける手がかりがない。余裕を小さくすると、会場の Wi-Fi が遅いときに、正直な人の時間が長く記録される。偽るには端末のコードを書き換える必要もある
- **見直す合図:** 正直な人の時間が長く記録されていると分かったとき（余裕を広げる）、知らない人も遊ぶ場で使うとき

### ホストの入力の制御文字

ホストは、題名・問題文・選択肢に、制御文字や見えない文字を入れて、投影の表示を崩せる。

- **受け入れる理由:** ホストは許可リストで選んだ人で、崩れるのも自分の部屋だけ。文字のまま描くので、スクリプトにはならない
- **見直す合図:** 知らない人をホストにするとき

### Trusted Types を使わないこと

Trusted Types は、文字列を HTML として読む API を、ブラウザに止めさせる仕組み。この設定は付けていない。

- **受け入れる理由:** 違反の報告を受け取る先がない。付けると、ライブラリの更新で違反が起きて画面が壊れても、気づけない。同じ危険は、React が文字として描くことと、lint で防いでいる
- **見直す合図:** CSP の違反の報告を受け取る仕組みを作るとき

### Renovate の App に、コードと workflow の書き込みを渡すこと

Renovate の App は Mend が運用していて、このリポジトリのコード・workflow・PR・Issue に書き込める。App が乗っ取られると、`main` のほかのブランチや PR を荒らされ、公開していない Dependabot の警告も読まれる。`main` は承認のルールセットが、本番は `production` の承認が止める。残る道は [ADR 0020](../adr/0020-update-pinned-tools-with-renovate.md) の「受け入れるリスク」にある。

- **受け入れる理由:** 権限を絞ると、workflow に書いた mise 本体を上げられない。自分で動かすと、守る鍵が増える
- **見直す合図:** Dependabot が mise に対応したとき、Renovate か Mend で権限や鍵が漏れる事故が起きたとき（まず App を外す）、開発者が増えたとき

### mise のチェックサムの lock を使わないこと

`mise.lock`（道具の取得先とチェックサムを記録するファイル）は置かない。node や pnpm はバージョンまで固定しているが、同じバージョンの配布物が差し替えられても気づけない。

- **受け入れる理由:** 防げるのは、一度使ったバージョンの配布物が、あとから差し替えられたときだけ。新しいバージョンが初めから汚れているときは、lock にもそのまま記録される。こちらは、公開から3日待つことで減らしている
- **見直す合図:** 道具の配布物が差し替えられた事件が起きたとき。lock の更新は Renovate に任せられる（2026-12-28 に確かめた）ので、置くことにしても手間は小さい

### API のバンドルのときに、wrangler と esbuild にトークンが届くこと

API の Worker は、トークンを持つ `wrangler deploy` の中でバンドルする。wrangler か、その中の esbuild が汚れると、トークンを取られる。

- **受け入れる理由:** 分けるには、wrangler がしているバンドルの決まりを自分で写すことになり、間違えると本番が壊れる。Hono などの依存は esbuild に読まれるだけで、動かない
- **見直す合図:** wrangler が、API の Worker もビルドとアップロードに分けられるようになったとき、wrangler や esbuild が汚された事件が起きたとき

### ビルドの step から、あとの step を書き換えられること

`deploy` の step は、同じファイルを使う。画面のビルドで動く依存が、この workflow を狙って汚れていると、あとの step が動かす wrangler を書き換えて、トークンに届ける。

- **受け入れる理由:** 狙いを定めない汚れは、トークンを渡さないことで防げる。トークンの step より前に依存のコードが動くのは、ビルドと、`pnpm install` のあとに動く husky だけ。依存の install スクリプトは、1つも許していない（`pnpm-workspace.yaml` の `allowBuilds`）。ビルドを別の job に分けても、トークンのある job は wrangler を npm から入れるので、塞げる範囲が狭い
- **見直す合図:** ビルドの依存が汚された事件が起きたとき、`deploy` にトークンを読む step を足すとき、ビルドを別の job に移しやすくなったとき

### ログに部屋 ID が7日残ること

部屋の URL は、Cloudflare のログに7日残る。ログを見た人は、その部屋が終わるまで参加できる。

- **受け入れる理由:** ログを見られるのは開発者だけ。部屋は3日で終わる。参加できるだけで、ほかの回答者にはなりすませない
- **約束:** 手元に残したログは、人に渡さず、どこにも貼らない（[logs.md](../runbooks/logs.md#ログに残るもの残らないもの)）
- **見直す合図:** ログを開発者以外も見るようになったとき

### デプロイのトークンが、ほかのプロジェクトの D1 に届くこと

デプロイのトークンは、Worker はズバクイの2つだけに絞る。けれど D1 の権限は、アカウント全体にしか付けられない。トークンが漏れると、同じアカウントのほかのプロジェクトの D1 も読み書きされる。

- **受け入れる理由:** 防ぐには専用のアカウントに分け、Worker・D1・URL をすべて作り直すことになる
- **残っていること:** 2026-12-20 より前に作ったトークンは、Worker の範囲も絞っていない。次の取り替えで絞る（[deploy.md](../runbooks/deploy.md#cloudflare-の-api-トークンを作る)）
- **見直す合図:** D1 を1つずつ選べるようになったとき、同じアカウントに、漏れて困るデータを持つプロジェクトが増えたとき

### 外したホストのデータが、D1 の Time Travel と部屋の DO に残ること

ホストを外しても、次の2か所にはしばらく残る（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)）。

- **D1 の Time Travel:** 7日残る。D1 全体を前の時点に戻す仕組みなので、行を選んで消せない
- **その人が作った部屋:** 問題セットの写しが、部屋が片づくまで残る（長くて10日。[寿命の仕組みより前に作った部屋](#寿命の仕組みより前に作った部屋のデータが残ること)は、もっと長い）。誤って外したときに戻せるよう、部屋は残す。片づいたあとも、DO の復元の仕組みで30日は戻せる
- **見直す合図:** 外したホストの部屋を、すぐに片づける必要が出たとき

### 外したホスト・締め出したホストの、開いたままの接続が残ること

ホストを `wrangler` のコマンドで外すと、開いたままの進行の接続は閉じない。画面から外したときも、部屋の DO を呼べなければ残る。

- **受け入れる理由:** コマンドから部屋の DO を呼ぶ方法がない。残った接続でできるのは、開いていた部屋の進行だけで、閉じたらつなぎ直せない
- **起きたとき:** 呼べなかった部屋の数は、ログの `host_connections_not_closed` に出る。すぐに止める方法は [host-allowlist.md](../runbooks/host-allowlist.md#すぐに止めたいとき) にある
- **見直す合図:** 問題セットを残したまま、画面から締め出す操作を足すとき

### 寿命の仕組みより前に作った部屋のデータが残ること

部屋を自動で片づける仕組みより前に作った部屋は、動くきっかけがあるまで片づかない。きっかけは、誰かが部屋を開く、ホストが一覧を開く、管理者がそのホストを画面から外す、のどれか。きっかけがなければ、参加者の名前・回答・問題が残り続ける。ホストをコマンドで外すと、一覧からも消えるので、その人の古い部屋は残りやすい。片づけに失敗し続けた部屋も、同じように残る。

- **受け入れる理由:** 中を見られるのは開発者だけ。すべて片づけるには、部屋を1つずつ起こす、1回だけの作業が要る。開いた時点で終わるので、古い部屋に参加はできない
- **見直す合図:** 古い部屋に入った人から、名前や回答を消してほしいと頼まれたとき

### 終わる前に離れた回答者の秘密が端末に残る

部屋が終わる前にタブを閉じ、そのあと開き直さなかった端末には、秘密が残る。共用の端末なら、次に使う人が、どの部屋に入ったかを読める。

- **受け入れる理由:** つながずに部屋の終わりを知る方法がない。残った秘密は、終わった部屋では使えない（[部屋の終わり](../architecture/frontend.md#部屋の終わり)）。その部屋を開き直せば消える
- **見直す合図:** 共用の端末で遊ぶ場面が増えたとき。保存した時刻も持てば、古いものを消せる

## この文書の直し方

- **守りを足したら、** 「確かめた守り」に1行足す。テストがなければ、どう確かめたかと日付を書く。確かめていない守りは書かない
- **ファイルやテストを移したら、** 表のリンクも直す
- **「これから入れる守り」が入ったら、** 効くことを確かめて「確かめた守り」へ移す
- **リスクを受け入れると決めたら、** 理由と見直す合図を書く。要件を変えるなら、[要件定義書](../requirements/zubatto-quiz.md)も同じ変更で直す
