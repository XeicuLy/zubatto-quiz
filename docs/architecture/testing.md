# テストの仕組み

どのテストが何を確かめているかと、テストの道具の使い方をまとめる。手元での動かし方は [README の「よく使うコマンド」](../../README.md#よく使うコマンド)にある。

```mermaid
flowchart TB
  A["変えた所"] --> B["計算や部品<br/>（単体テスト）"]
  A --> C["API と部屋の DO<br/>（Workers のテスト）"]
  A --> D["画面から始まる流れ<br/>（通しの E2E）"]
  A --> E["サーバーが送るデータの形<br/>（契約テスト）"]
  A --> F["大人数での速さ<br/>（リハーサル用のボット）"]
```

`pnpm run test` で動くのは、単体テストと Workers のテスト。E2E は CI でも動き、契約テストとボットは必要なときに手で動かす。

## テストを書く基準

テストは、安心してコードを変えられるようにするために書く。次の順に考え、書かない理由が1つでもあれば書かない。今あるテストを残すか消すかも、同じ基準で決める。

1. **壊れたら、テストがなくてもすぐ気付くか。** 気付くなら書かない（例: 必須の環境変数が足りず、起動できない）
2. **気付かないまま壊れたとき、害は大きいか。** 小さいなら書かない（例: 文書のリンク切れ）
3. **動きや、離れた2か所の関係を確かめているか。** 設定の値を書き写しただけなら書かない

TDD は進め方の1つで、目的ではない。文書と設定には、原則としてテストを足さない。

## Workers のテスト

API と部屋の DO のテストは、本番と同じ種類の実行環境（workerd）を手元で動かし、その中で走る。D1 と DO も本物に近いものが使える。

- **テストの道具**（`runInDurableObject` など）は `cloudflare:test` から、`env` と `exports` は `cloudflare:workers` から import する（`cloudflare:test` にもあるが、非推奨）
- **DO の休止と再起動**は `evictDurableObject` で試す。そのまま呼ぶと接続は残り、`{ webSockets: 'close' }` を渡すと接続も切れる
- **時刻**は `vi.setSystemTime` で進める。DO の中の時計も一緒に進む。アラームは `runDurableObjectAlarm` で動かす。締切から結果までの速さを測るテストだけは、時計を偽物にしない
- **D1 は、テストの間で空にならない。** `beforeEach` でテーブルを空にする
- **DO の関数の失敗**を確かめるときは、`room/initialize.test.ts` の `settle` で包む。包まないと、テストは通っても実行全体が落ちる
- **見えない文字**は、`'\u200D'` のようにエスケープで書く。Claude Code の Write ツールは、エスケープを文字そのものに変えてしまうので、スクリプトで書くか、書いたあとで確かめる

Workers の型のファイル（`worker-configuration.d.ts`）は、リポジトリに入れない。`pnpm run tsc` が毎回作り直す。`wrangler.jsonc` を変えたあと、エディタの型も新しくしたいときは次を動かす。

```sh
pnpm --filter @zubatto-quiz/api run types
```

## HTTP と WebSocket のテストの道具

要求や接続を手で組み立てずに、`apps/api/test/` の道具を使う。

| やりたいこと                     | 使うもの                                                             |
| -------------------------------- | -------------------------------------------------------------------- |
| テスト用のホストを用意する       | `host-request.ts` の `resetHosts`（`beforeEach` で呼ぶ）             |
| ホストとして API を呼ぶ          | `apiRequestAs`。ヘッダーを自分で決めたいときだけ `apiRequest`        |
| GitHub の応答を差し替える        | `github-stub.ts` の `stubGithubUsers`                                |
| 決まった回数で断られるのを試す   | `fake-limiter.ts` の `fakeLimiter` と `fetchWithBindings`            |
| 部屋を作り、つないで名乗る       | `room-socket.ts` の `newRoom`・`joinPlayer`・`connectHost`           |
| 送って、届いたものを全部受け取る | `exchange`。`invalid_state` で断られるはずの操作は `exchangeRefused` |

ルートを足すと、次のテストが付け忘れを見つける。

- **`route-guards.test.ts`・`throttle-routes.test.ts`**: 全体の守りと、要求の絞り込み
- **`admin-routes.test.ts`**: 管理者だけのルートの確認。`EXAMPLES` に要求の例を足す
- **`openapi-routes.test.ts`**: `openapi.json` への書き忘れ。状態コードの違いは見ないので、[契約テスト](#契約テスト)で確かめる

## テスト専用のログイン

E2E は GitHub を通らず、`POST /api/e2e/login` でログインする。呼ぶたびに、新しいホストを作って Cookie を返す。

この入口は、誰でもホストになれる抜け道でもある。だから本番のコードには入れず、E2E 専用の入口のファイル（`apps/api/test/e2e-entry.ts`）にだけ置く。環境変数で閉じておく形にもしない。設定を1つ間違えただけで、本番に抜け道が開くため（[ADR 0003](../adr/0003-host-identification-and-host-connection.md)）。

本番のバンドルにこの入口が入っていないことは、`test/bundle/production-bundle.test.ts` が確かめる。

## Swagger UI で HTTP API を試す

API の一覧を見て、その場で呼べる画面が `/api/docs` にある（[ADR 0011](../adr/0011-hono-api-contract.md)）。外部のスクリプトを読むので、本番には置かない。`vite dev` と E2E のときだけ、API の Worker の入口を、この画面を足したもの（`apps/api/test/` の `dev-entry.ts` と `e2e-entry.ts`）に替える。

ふだんは、開発の環境で開く。

1. `pnpm --filter @zubatto-quiz/web run dev` を動かし、`http://localhost:5173/login` から GitHub でログインする
2. 同じブラウザで `http://localhost:5173/api/docs` を開き、各ルートの Try it out から送る

GitHub の設定がないときは、E2E の環境で開く。

1. `pnpm --filter @zubatto-quiz/web run e2e:serve` を動かし、`http://localhost:4173/api/docs` を開く
2. 開発者ツールのコンソールで次を動かし、テスト用のホストとしてログインする。画面の Authorize は、ブラウザが `Cookie` ヘッダーを付けさせないので使えない

   ```js
   const { cookies } = await (await fetch('/api/e2e/login', { method: 'POST' })).json();
   for (const { name, value } of cookies) document.cookie = `${name}=${value}; path=/`;
   ```

3. 401 のままなら、`localhost` の Cookie を消してから、もう一度動かす。Cookie はポートで分かれないので、開発の環境でログインしたものが残っていると、上書きできない

## 通しの E2E

`e2e/` の Playwright のテストは、本物のブラウザで、画面からサーバーまでを通して確かめる。`pnpm run e2e` で動く。

| ファイル                   | 確かめること                                    |
| -------------------------- | ----------------------------------------------- |
| `full-game.spec.ts`        | ログインから最終ランキングまでの1ゲーム         |
| `player-reconnect.spec.ts` | リロード、別のタブ、回線切れからのつなぎ直し    |
| `csp.spec.ts`              | 外部やインラインのスクリプトを止める設定（CSP） |
| `a11y.spec.ts`             | アクセシビリティ                                |
| `host-lobby-fit.spec.ts`   | 投影する待機画面が、スクロールなしで収まること  |

- **人ごとに `browser.newContext()` を分ける。** Cookie と localStorage が別になり、ホストと回答者が混ざらない
- **下ごしらえは API で済ませる。** 画面を通さずに書き込むときは `helpers/api.ts` の `postFromScreen` を使う。`Origin` を付けないと、API に断られる
- **回線切れ**は `helpers/player.ts` の `relayPlayerSocket` で起こす。Playwright の `setOffline` では、開いている WebSocket は切れない

### 本番と同じビルドで動かす

E2E は、本番と同じように `vite build` し、`vite preview` で動かして確かめる。違うのは、API の Worker の入口（[テスト専用のログイン](#テスト専用のログイン)）とデータだけ。`vite dev` は使わない。CSP などのヘッダー（`_headers`）が効かないため。ビルドから起動までを `e2e:serve` がまとめて行う。

- **データは分かれている。** D1 と部屋の DO は `.wrangler/e2e` に置き、起動のたびに空にする。D1 の名前も `zubakui-e2e` にして、binding 名（`DB`）で指すコマンドに誤って `--remote` を付けても、本番の D1 に届かないようにしている。本番の名前 `zubakui` を直接書いたときは、`--env e2e` を付けても守れない
- **画面の Worker をデプロイするときは、必ず直前に `vite build` をやり直す。** E2E のビルドは、`wrangler deploy` が読む設定（`.wrangler/deploy/config.json`）を E2E のものに書き換える
- `CLOUDFLARE_ENV=e2e` は、ビルドにだけ付ける。`vite preview` は、ビルドの結果をそのまま読む

### アクセシビリティの自動チェック

`a11y.spec.ts` は、axe という道具で画面を調べる。色のコントラストも見る。コントラストの違反が出たら、まず `apps/web/test/contrast.test.ts` の表に、足りない色の組がないかを見る。

## ブラウザを操作して画面を確かめる

Playwright MCP などで、`e2e:serve` の画面を開いて確かめるとき（[画面を実際に確かめる](frontend.md#画面を実際に確かめる)）に使う。

- **回答者を何人も入れるには、** タブを増やさず、`tools/loadtest` の `Bot.join` を使う
- **スクリーンショットは、** `.playwright-mcp/` の下に置く。コミットされない
- **QR が読めるかは、** 画面を撮り、Chromium の `BarcodeDetector` で読ませる。画像は `fetch('data:…')` では渡せない。CSP に止められるので、`atob` で戻す
- **秘密の値を使うスクリプトを書くなら、** `apps/api/.dev.vars` をスクリプトの中で読み、値を画面やログに出さない

## 使い方の画像を撮り直す

使い方のページ（`/guide`）の画像は、実際の画面を撮ったもの。写っている画面を変えたら、同じ変更で撮り直し、画像の差分を見てからコミットする。

```sh
pnpm run guide:shots
```

ホスト1人と回答者3人で遊び、要所で撮る（`e2e/guide-screenshots/capture.ts`）。部屋の ID と QR コードは撮るたびに変わるので、画面を変えていなくても画像は変わる。**画面を変えていないなら、撮り直した画像はコミットしない。**

## リハーサル用のボット

`tools/loadtest` のボットは、たくさんの回答者のふりをして1ゲームを遊び、出題や締切の知らせが届くまでの時間と、回答の取りこぼしを測る。使い方と Cookie の扱いは [tools/loadtest/README.md](../../tools/loadtest/README.md) に、本番の環境で測った結果は [o2-rehearsal.md](../rehearsal/o2-rehearsal.md) にある。

リハーサルで使ったリクエストの数は、`wrangler tail` ではなく Cloudflare のダッシュボードで見る。`wrangler tail` は、混むと一部を捨てるため。

## 契約テスト

サーバーが送るデータが、仕様（`ws.schema.json` と `openapi.json`）どおりかを、外からつないで確かめる。今のサーバーと、練習用の Go 版の両方に、同じテストを向けられる（[ADR 0008](../adr/0008-go-migration-hosting.md)）。ただし、Go 版にまだない管理者の API の場面は落ちる。

```mermaid
flowchart TB
  T["契約テスト"] -->|1ゲーム遊ぶ| S["今のサーバー<br/>または Go 版"]
  S -->|届いたデータ| T
  J["ws.schema.json<br/>openapi.json"] -->|照らし合わせる| T
```

- **読む仕様は、書き出した JSON だけ。** protocol の TypeScript は import しない。同じ zod で作って同じ zod で確かめると、ずれを見逃すため
- 接続先は `CONTRACT_ORIGIN` で渡す。渡さなければ、サーバーが要るテストは飛ばす。だから `pnpm run test` は、サーバーなしで動く

使い方は [tools/contract/README.md](../../tools/contract/README.md) にある。
