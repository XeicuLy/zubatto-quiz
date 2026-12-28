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
