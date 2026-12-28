# ズバッとクイズ

ズバッとクイズ（ズバクイ）は、正解したかどうかに加えて、答えた速さも点数にするリアルタイムの4択クイズ。ホストが部屋を作って URL を共有し、回答者はスマホからログインなしで参加する。

Cloudflare の無料プランの上で、TypeScript だけで動く。画面の Worker（`apps/web`）と、API と部屋の Durable Object の Worker（`apps/api`）の2つに分かれている。

## 文書

| 場所                                                                   | 中身                                                                  |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [docs/architecture/overview.md](docs/architecture/overview.md)         | 全体像。構成図と1問の流れ。初めて読むならここから                     |
| [docs/README.md](docs/README.md)                                       | 文書の入口。読む順番、ADR の一覧、用語集（要件 ID・T 番号・①②③ など） |
| [docs/requirements/zubatto-quiz.md](docs/requirements/zubatto-quiz.md) | 要件定義書。要件の ID（`F*`・`P*`・`S*` など）はここで決める          |
| [docs/adr/](docs/adr/)                                                 | 技術の判断の記録（ADR）                                               |
| [docs/design/](docs/design/README.md)                                  | 画面のデザインモック                                                  |
| [docs/runbooks/](#運用の手順書)                                        | コードで表せないものの手順書                                          |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                     | コントリビュートの方針と進め方                                        |

## 開発環境を作る

前もって [mise](https://mise.jdx.dev/) と git を入れておく。node と pnpm の版は `.mise.toml` で決まっているので、mise が入れる。

1. 依存を入れる

   ```sh
   make setup
   ```

2. ローカル用の GitHub OAuth App を作る（[github-oauth-apps.md](docs/runbooks/github-oauth-apps.md)）
3. `apps/api/.dev.vars.example` を `apps/api/.dev.vars` に写し、空の値を埋める（[secrets.md](docs/runbooks/secrets.md#ローカル-appsapidevvars)）
4. 開発用のサーバーを動かし、`http://localhost:5173` を開く。ローカルの D1 へのマイグレーションも、動かす前に当てる（当て済みなら何もしない）

   ```sh
   make dev
   ```

   `vite dev` 1つで、画面の Worker と API の Worker（部屋の DO と D1 を含む）がローカルの Workers の実行環境で動く（ADR 0006）。API の Worker だけを `wrangler dev` で動かすことはしない。ブラウザからは画面の Worker の `/api/*` を通して呼ぶ作りなので、ログインや `Origin` の確認が合わなくなる

5. ローカルの D1 の許可リストに、自分の GitHub のユーザー ID を入れる（[host-allowlist.md](docs/runbooks/host-allowlist.md)。`--local --persist-to ../web/.wrangler/state` を付ける）。D1 の表は手順4で作られる
6. `http://localhost:5173/login` から GitHub でログインできることを確かめる

### よく使うコマンド

`make` だけを打つと、使えるコマンドの一覧がグループごとに出る（`make help` と同じ）。make は日々の近道で、正本は `package.json` の pnpm のスクリプト（手順書と CI は pnpm のコマンドを書く）。

```sh
make                # コマンドの一覧
make dev            # 開発用のサーバー（ローカルの D1 にマイグレーションを当ててから vite dev）
make storybook      # UI の部品のカタログ（http://localhost:6006）
make e2e-serve      # E2E と同じビルドを vite preview で動かす（http://localhost:4173）
make check          # CI と同じ確認（整形・lint・型チェック・テスト）をまとめて走らせる
make e2e            # 通しの E2E（Playwright）。ホストのログインから最終ランキングまで
make fmt            # 整形する
make test           # すべてのテスト
make test P=<名前>  # 1つのパッケージのテスト（api・api-bundle・web・protocol・scoring・contract・docs・loadtest・release）
make types          # エディタ用の Workers の型を作り直す（wrangler.jsonc を変えたあと）
make schema         # protocol の ws.schema.json と openapi.json を書き出す
make guide-shots    # 使い方のページ（/guide）の画像を撮り直す
make contract       # 契約テストをサーバーに向けて走らせる（先に別のターミナルで make e2e-serve）
make logs-api       # 本番につなぎ、API の Worker のログを logs/ に残す（logs-web は web の Worker）
make host-data-check  # D1 にホストの個人情報が残っていないか読む（REMOTE=1 で本番）
make loadtest       # リハーサル用のボット（先に make e2e-serve と、環境変数 ZUBAKUI_HOST_COOKIE）
```

- E2E を初めて走らせる前に、`pnpm exec playwright install chromium` でブラウザを入れる。E2E は本番と同じビルドを `vite preview`（`http://localhost:4173`）で動かすので、CSP の `_headers` も効く。ログインは GitHub を通らず、テスト専用の API の入口（`apps/api/test/e2e-entry.ts`、`wrangler.jsonc` の `env.e2e`）で行う。本番のデプロイには入らない（ADR 0003）
- E2E の D1 と DO は `apps/web/.wrangler/e2e` に置き、走らせるたびに空から始める。`vite dev` のデータ（`.wrangler/state`）には触れない
- `make e2e` と `make guide-shots` は、4173 に自分でサーバーを立てる。`make e2e-serve` を動かしたままだと「is already used」で落ちるので、先に止める。`make guide-shots` も初めては `pnpm exec playwright install chromium` が要る
- `make contract` と `make loadtest` は、`ORIGIN`（初期値は `http://localhost:4173`）の `/api/health` が応えないと、案内を出して止まる。`make contract` は `CONTRACT_ORIGIN` を必ず付けて走らせるので、シナリオが飛ばされて成功に見えることはない
- `make loadtest` の Cookie は環境変数 `ZUBAKUI_HOST_COOKIE` だけで受け取る。取り方は [tools/loadtest/README.md](tools/loadtest/README.md#手元で試す) にある。部屋とボットの数は `make loadtest ROOMS=1 BOTS=20` のように変える。標準出力には表だけが出るので、`make loadtest > result.md` で表を残せる
- `make logs-api`・`make logs-web` と `make host-data-check REMOTE=1` は本番につなぐので、先に `apps/api` で `pnpm exec wrangler login` する。ログは `logs/<api か web>-<日時>.json` に追記で書き、最後に記録してから7日は消さない（[docs/runbooks/logs.md](docs/runbooks/logs.md#本番中に手元のファイルに残す)）。`make host-data-check` は SELECT だけで、`REMOTE=1` が無いと `make dev` の D1 を読む。本番に書き込むコマンド（デプロイ、`host-data:scrub` など）は make に無いので、手順書のとおり pnpm で打つ

- テストは `.dev.vars` も Cloudflare のアカウントも要らない。D1 と DO は、ローカルの Workers の実行環境で動く
- D1 のスキーマを変えたら `make db-generate NAME=<名前>` でマイグレーションを作る。次の `make dev` が手元の D1 に当てる

## 本番の環境を一から作る

次の順に行う。初めて作るときも、作り直すときも同じ。

1. Cloudflare のアカウント（Workers Free）を用意し、`apps/api` で `pnpm exec wrangler login` する
2. 本番の D1 を作る（ADR 0005）

   ```sh
   cd apps/api
   pnpm exec wrangler d1 create zubakui --location apac --update-config=false
   ```

   - `--update-config=false` で、D1 を `wrangler.jsonc` に足さない。D1 の ID はリポジトリに入れない。wrangler は名前（`zubakui`）で D1 を探す。付けないと「Would you like Wrangler to add it on your behalf?」と聞かれ、既定が yes なので、Enter だけで ID が書き込まれる（wrangler 4.149.0 で 2026-10-18 に確かめた）
   - `--location apac` を付けないと、コマンドを実行した場所の近くに置かれる。あとから場所は変えられない。都市は選べず、地域だけを選べる。置かれた地域は `pnpm exec wrangler d1 info zubakui` の `running_in_region` で確かめる

3. 本番用の GitHub OAuth App を作る（[github-oauth-apps.md](docs/runbooks/github-oauth-apps.md)）
4. API の Worker にシークレットを入れる（[secrets.md](docs/runbooks/secrets.md#本番-wrangler-secret-put)）。初めてのときは、ここで空の API の Worker ができる
5. Cloudflare の API トークンを作り、アカウント ID とあわせて GitHub の Environment（`production`）の secret に入れ、Required reviewers に自分を足す（[deploy.md](docs/runbooks/deploy.md#はじめに一度だけ用意するもの)）。トークンは、はじめは[「Worker を作るとき」](docs/runbooks/deploy.md#worker-を作るとき)の権限で作り、2つの Worker ができてから絞る
6. GitHub Actions のデプロイの workflow を、最新の `v*` タグの上で動かす（[deploy.md](docs/runbooks/deploy.md#出し直す前の版に戻す)）。マイグレーション → API の Worker → 画面の Worker の順に行われ、新しい版は作らない。最新のタグが v1.3.0 までなら、そのタグの deploy.yaml の `target` に `all` を選ぶ（既定の `web` では API の Worker が作られない）。手元からはデプロイしない（ADR 0005）
7. 本番の D1 の許可リストに自分を入れる（[host-allowlist.md](docs/runbooks/host-allowlist.md)）
8. 本番の URL の `/login` から GitHub でログインし、最終ランキングまで通せることを確かめる（[deploy.md](docs/runbooks/deploy.md#デプロイのあとに確かめる)）
9. リポジトリを作り直したときは、main の2つのルールセットも作り直す（[branch-protection.md](docs/runbooks/branch-protection.md)）。`v*` のタグのルールセットは、App ID が要るので 10 で作る
10. リポジトリを作り直したときは、リリースの GitHub App と Environment `release`、squash だけのマージの設定、`v*` のタグのルールセットも用意し直す（[release.md](docs/runbooks/release.md#はじめに一度だけ用意するもの)）。production に `v*` のタグを許すのは、タグのルールセットを作ったあと

本番の最中は、何もデプロイしない。API の Worker をデプロイすると、部屋の WebSocket がすべて切れることがある（ADR 0006）。デプロイはいつも全体を出すので、画面だけを出す道もない（ADR 0012）。

## 運用の手順書

| 手順書                                                       | いつ使うか                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| [github-oauth-apps.md](docs/runbooks/github-oauth-apps.md)   | GitHub OAuth App を作る・Client Secret を作り直す                             |
| [secrets.md](docs/runbooks/secrets.md)                       | `.dev.vars` を書く・本番のシークレットを入れる・変える                        |
| [deploy.md](docs/runbooks/deploy.md)                         | 本番にデプロイする・API トークンを入れる・作り直す                            |
| [host-allowlist.md](docs/runbooks/host-allowlist.md)         | ホストを足す・外す（取り消す）                                                |
| [host-data.md](docs/runbooks/host-data.md)                   | 前からあるホストの行を保存の規則にそろえる・データを消してほしいと頼まれた    |
| [stop-and-usage.md](docs/runbooks/stop-and-usage.md)         | 本番の前後に使用量を確かめる・すぐに止める                                    |
| [event-abuse.md](docs/runbooks/event-abuse.md)               | 外から送り続けられて無料枠が速く減っている・要求の絞り込みの上限を変える      |
| [backup-restore.md](docs/runbooks/backup-restore.md)         | D1 を前の時点に戻す・ファイルに書き出す・マイグレーションの前に位置を控える   |
| [incident.md](docs/runbooks/incident.md)                     | secret が漏れた・アカウントが奪われた・部屋が荒らされている                   |
| [secret-rotation.md](docs/runbooks/secret-rotation.md)       | secret を年に1回取り替える                                                    |
| [dashboard-settings.md](docs/runbooks/dashboard-settings.md) | GitHub と Cloudflare の画面にしか無い設定を確かめる                           |
| [logs.md](docs/runbooks/logs.md)                             | 本番中と本番のあとにエラーのログを見る・手元に残す                            |
| [branch-protection.md](docs/runbooks/branch-protection.md)   | main と `v*` のタグのルールセットを見る・作り直す・一時的に止める             |
| [release.md](docs/runbooks/release.md)                       | 版の上がり方・CHANGELOG の PR をマージする・GitHub App を作る・鍵を入れ替える |
| [dependencies.md](docs/runbooks/dependencies.md)             | 依存の更新の PR を読む・手で上げる・`ci` や `audit` が落ちた                  |
| [tools/loadtest/README.md](tools/loadtest/README.md)         | 本番の前に、ボットで同時参加を再現してリハーサルする                          |

## コントリビュート

コントリビュートは、開発者の知り合いからだけ受け付ける。進め方は [CONTRIBUTING.md](CONTRIBUTING.md) にある。
