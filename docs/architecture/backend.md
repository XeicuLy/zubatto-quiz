# バックエンドの仕組み

`apps/api`（API の Worker と部屋の DO）と、それが使う `packages/protocol`・`packages/scoring` の仕組み。初めて読むときは、先に[全体像](overview.md)を読む。

細かい理由は、守っているコードのそばのコメントと [ADR](../adr/) にある。コードを書くときの約束は [CLAUDE.md](../../CLAUDE.md) にまとめている。

## 全体の形

```mermaid
flowchart TB
  B["ブラウザ"] --> W["画面の Worker"]
  W --> G
  subgraph API["API の Worker"]
    G["全部の要求に共通の確認"] --> H["ホスト用の API"]
    G --> S["部屋への入口"]
  end
  H --> D[("D1")]
  H --> R["部屋の DO"]
  S --> R
```

- **部屋ごとに、DO（Durable Object）という小さなサーバーが1つだけ動く。** 参加者、回答、得点は、すべてその中で決まる（[ADR 0001](../adr/0001-backend-runtime-and-realtime-transport.md)）
- **ブラウザから見えるサーバーは1つ。** 画面の Worker が `/api/` で始まる要求を API の Worker へ渡す（[ADR 0006](../adr/0006-spa-and-api-worker-layout.md)）
- **本番の最中は `apps/api` をデプロイしない。** 部屋の接続がすべて切れるため

## HTTP の守り

どのルートでも、着く前に同じ確認を通る。ルートごとに書くと付け忘れるので、`http/guards.ts` の1か所にまとめている（[ADR 0017](../adr/0017-throttle-in-api-worker.md)）。

```mermaid
flowchart TB
  A["要求"] --> B{"自分の画面から<br/>送られたか"}
  B -->|はい| C{"本文の大きさは<br/>上限の中か"}
  C -->|はい| D["ルート"]
  B -->|いいえ| E["403 で断る"]
  C -->|いいえ| F["413 で断る"]
```

送り元は `Origin` ヘッダーで見分ける。よそのサイトが、ログイン中のホストになりすまして書き込むのを防ぐためで、読むだけの GET は確かめない。curl などで書き込みを試すときは、`Origin` を付ける。

どの応答にも、中身の型の推測とキャッシュを止めるヘッダー（`nosniff`・`no-store`）を付ける。

### 要求の絞り込み

短い時間に多すぎる要求も断り、無料枠が速く尽きるのを防ぐ。部屋への接続とログインの開始は IP アドレスごとに、ホストの書き込みは人ごとに数える。

- 会場の人はみんな同じ IP アドレスに見える。だから部屋への接続の上限は、全員が一度に入っても通る数にしている
- Cloudflare が数えるのはだいたいの数で、上限を超えてもしばらく通ることがある。1日の無料枠そのものは守れない

上限の値は `wrangler.jsonc` に、コードは `http/throttle.ts` にある。

## ホストの認証

ホストは GitHub でログインする。ホストになれるのは、許可リストに載っている人だけ（[ADR 0003](../adr/0003-host-identification-and-host-connection.md)）。ログインのあとも、要求のたびに確かめる。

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

- **管理者**は、画面からホストを足したり外したりできるホスト。管理者の印は、コマンドでだけ付け外しする（[ADR 0013](../adr/0013-host-admin-role.md)）
- **個人情報は持たない。** D1 に残すのは GitHub の ID と名前だけ（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)）
- **画面からホストを外す**と、その人の問題セットも消え、元には戻せない。コマンドで外したときの違いは[手順書](../runbooks/host-allowlist.md#外したあとも続くもの)にある

コードは `auth/` にあり、ホストの足し外しは `routes/admin-hosts.ts` から読む。

## 問題セットと部屋を作る

部屋を作るときに、問題セットを D1 から部屋の DO へまるごと写す。そのあと部屋は D1 を読まないので、D1 が遅くても進行は止まらず、元の問題セットを編集しても、開いている部屋の問題は変わらない（[ADR 0002](../adr/0002-question-set-storage-and-room-handoff.md)）。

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

- **自分のものだけが見える。** D1 を読み書きする関数は、どれも持ち主の ID を必ず受け取る。ほかのホストのものは、ないものと同じ 404 になる
- **部屋の状態は D1 に写さない。** 2か所に置くと食い違うため、部屋の一覧は、部屋の DO に今の状態を尋ねて作る（[ADR 0018](../adr/0018-list-open-rooms-in-d1.md)）
- **持てる数に上限がある。** 問題セットも部屋も、上限を超える作成は 409 で断る

入口は `routes/question-sets.ts` と `routes/rooms.ts` にある。

## 参加とつなぎ直し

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

- **秘密は、WebSocket の最初のメッセージでだけ送る。** URL やログには残さず、DO が持つのも、秘密から計算したハッシュだけ
- **新しい接続を優先する。** 同じ人が別のタブでつなぐと、古いほうを閉じる
- **断る理由は、番号（close code）で伝える。** 部屋がないときなどは、いったん接続を受け入れてから閉じる。HTTP のエラーで断ると、ブラウザには理由が見えないため。よその画面からの接続と、ログインしていないホストだけは、受け入れずに HTTP のエラーで断る
- **ホストの接続**は、入口が別にある。ログインと、部屋の持ち主かどうかを確かめる

入口は `routes/ws.ts`、参加の処理は `room/handlers/join.ts` と `room/handlers/resume.ts` にある。

### 同時に起きる処理の約束

部屋の DO は、1つずつ順に処理する。ただし、`await` で待っているあいだには、ほかの処理が割り込むことがある。だから、**確かめてから書き込むまでのあいだに `await` を書かない**。たとえば、人数を数えてから参加者に加えるまでに割り込まれると、51人目が入ってしまう。

### 送り続ける接続を切る

つながったあとのメッセージは、部屋の DO が接続ごとに数える。多すぎるとき、長すぎるとき、読めないものが続いたときは、その接続を閉じる。値と数え方は `room/violations.ts` にある。

## 進行と採点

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

③ は、ホストが出したいときだけ出す。最後の2問では、結果を最後まで楽しめるように出せない。順番の決まりは protocol の `room-flow.ts` に1つだけあり、部屋の DO とホストの画面が同じものを使う。

- **時間切れは、DO のアラーム（決めた時刻に DO を起こす仕組み）で締め切る。** 遅れることがあるので、回答や操作が届いたときにも、締切を過ぎていないかを確かめる
- **締切と採点は、まとめて保存する。** 途中で障害が起きても、「締め切ったのに得点がない」問題は残らない
- **正解は、締切まで部屋の DO の外に出さない。** ① の結果は、回答者には本人の分だけを送る
- **順位は保存しない。** 配るたびに、得点と回答から作り直す。だから、つなぎ直した端末にも同じ結果を送り直せる
- **点数と順位の計算は `packages/scoring` だけにある。** 配点を変えるときは `config.ts` だけを直す

操作を受けるのは `room/handlers/`、結果を作るのは `room/results.ts` にある。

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

終わると、全員の接続を閉じる。片づけると、部屋の DO のデータをすべて消す。日数は `room/lifetime.ts` に、アラームの予定の決め方は `room/alarm.ts` にある。

## メッセージの形

画面と API が送り合うデータの形は、`packages/protocol` に zod で1つだけ書く。部屋の DO は受け取るときも送るときも、画面は受け取るときに、これで確かめる（[ADR 0011](../adr/0011-hono-api-contract.md)）。

```mermaid
flowchart TB
  Z["zod のスキーマ"] --> S["画面と API が使う"]
  Z -->|書き出す| J["ws.schema.json<br/>openapi.json"]
  J --> C["契約テストと Go 版が読む"]
```

- **スキーマを変えたら、次で JSON を書き出し直す。** 忘れるとテストが落ちる

  ```sh
  pnpm --filter @zubatto-quiz/protocol run schema
  ```

- **API のルートを足したり変えたりしたら、`src/openapi.ts` も手で直す。** ルートの書き忘れはテストで分かるが、404 や 409 などの状態コードの書き忘れは分からない
- **サーバーのメッセージに項目を足すときは、`.default()` を付ける。** 新しい画面が、古い API のメッセージも読めるようにするため

API を手元で試すときは、[Swagger UI](testing.md#swagger-ui-で-http-api-を試す) を使う。

## データの置き場所

D1 も部屋の DO も、中身は SQLite というデータベース。

| 場所      | 入っているもの                                                     | 表の形           |
| --------- | ------------------------------------------------------------------ | ---------------- |
| D1        | ログインの情報、許可リスト、問題セット、部屋の持ち主               | `db/schema/`     |
| 部屋の DO | 今の段階、写した問題と正解、回答者の名前、回答、締切で決まった得点 | `room/schema.ts` |

表の変更は、どちらも**後ろに足すだけ**にする。デプロイ済みの SQL は直さない。

- **D1**: 次で SQL を作り、手で直さない。手元の D1 には、続けて `db:migrate:local` で当てる

  ```sh
  pnpm --filter @zubatto-quiz/api run db:generate --name <名前>
  pnpm --filter @zubatto-quiz/api run db:migrate:local
  ```

- **部屋の DO**: `ROOM_MIGRATIONS` の後ろに新しいバージョンを足す。部屋の DO が起きたときに、足りない分だけを当てる
