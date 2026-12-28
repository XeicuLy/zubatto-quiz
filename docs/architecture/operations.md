# 運用の仕組み

本番へのデプロイ、リリース、依存の更新、ログの仕組み。初めて読むときは、先に[全体像](overview.md)を読む。手を動かす手順は、[README の「運用の手順書」](../../README.md#運用の手順書)から開く手順書（runbook）にある。

細かい理由は、守っているファイルのそばのコメントと [ADR](../adr/) にある。

## 全体の形

本番へは、GitHub Actions の `deploy.yaml` からだけ出す。自分の PC から `wrangler deploy` はしない。

```mermaid
flowchart TB
  A["手で動かす<br/>（バージョンの上げ方を選ぶ）"] --> V["verify-ci<br/>出してよいかを確かめ、<br/>次のバージョンを決める"]
  V --> P["自分が承認する"]
  P --> D["deploy<br/>D1 → API → 画面 の順に出す"]
  D --> R["release<br/>CHANGELOG の PR と<br/>Release を作る"]
```

- **本番の最中はデプロイしない。** API の Worker を入れ替えると、部屋の接続がすべて切れる
- **バージョンは、デプロイできたコミットに付ける。** 失敗したデプロイの番号は残らない（[ADR 0012](../adr/0012-release-after-deploy-with-changelogen.md)）
- **前のバージョンに戻すときは、そのタグの上で動かす。** 新しいバージョンは作らないので、`release` は動かない

手順は [deploy.md](../runbooks/deploy.md) と [release.md](../runbooks/release.md) にある。

## インフラの管理

Worker や D1 の設定は `wrangler.jsonc` に書く。ほかの道具（Terraform など）は、本番には使わない（[ADR 0005](../adr/0005-infrastructure-management.md)）。

- **秘密の値は、設定のファイルにも workflow にも書かない。** アプリが使う値は、`wrangler secret put` で Cloudflare に直接入れる（[secrets.md](../runbooks/secrets.md)）。デプロイとリリースに使う鍵は、GitHub の Environment の secret に置く
- **設定で表せないものは、手順書に書く。** GitHub と Cloudflare の画面にしかない設定は、年に1回、[dashboard-settings.md](../runbooks/dashboard-settings.md) で確かめる

## ルールセット

ルールセットは、ブランチやタグへの操作を GitHub に止めさせる設定。3つあり、同じ内容の JSON を `docs/runbooks/` に置いている。

| 名前           | 止めること                                                      |
| -------------- | --------------------------------------------------------------- |
| `main`         | 必須のチェック（`ci`・`e2e`・`pr-title`）が通らない PR のマージ |
| `main-review`  | 自分のほかが作った PR を、自分の承認なしにマージすること        |
| `release-tags` | リリースの App のほかが、`v*` のタグを作る・動かす・消すこと    |

- **`main` には例外を作らない。** `main-review` の例外は自分だけで、1つにまとめると、自分が必須のチェックまで飛ばせてしまう（[ADR 0020](../adr/0020-update-pinned-tools-with-renovate.md)）
- **本番の修正と関係のない理由で落ちるチェックは、必須にしない。** Storybook のビルド（`storybook`）と、依存の脆弱性の確認（`audit`）がこれに当たる

作り方と止め方は [branch-protection.md](../runbooks/branch-protection.md) にある。

## デプロイの workflow

### verify-ci

承認の前に、次のことを確かめる。どれかが当てはまれば止まる。

- コミットが `main` にない、または必須のチェックが通っていない（動いている途中なら待つ）
- バージョンの上げ方に `auto` を選んだのに、バージョンを上げる変更がない
- 前のリリースのタグが、もうこのコミットに付いている。または、そのタグまでの変更が、このコミットに入っていない
- 前のリリースの CHANGELOG の PR が、まだマージされていない

前のバージョンに戻すときは、1つ目だけを確かめる。

必須のチェックの名前は、ルールセットから読む。workflow に写すと、片方だけ変わったときに気づけないため。

### トークンを wrangler だけに渡す

Cloudflare のトークンがあれば、本番を書き換えられる。だから、`deploy` の中でも、`wrangler` を動かす3つの step にだけ渡す。

```mermaid
flowchart TB
  A["依存を入れる"] --> B["画面をビルドする"]
  B --> C["D1 のマイグレーション"]
  C --> D["API を出す"]
  D --> E["画面を出す"]
  subgraph T["トークンを渡す step"]
    C
    D
    E
  end
```

画面のビルドで動く Vite のプラグインなどには、トークンが届かない。同じ理由で、`deploy` は、ほかの job が書き込めるキャッシュも読まない。

それでも残る危険が2つある。[wrangler と、その中の esbuild には届くこと](../security/threat-model.md#api-のバンドルのときにwrangler-と-esbuild-にトークンが届くこと)と、[ビルドがあとの step を書き換えられること](../security/threat-model.md#ビルドの-step-からあとの-step-を書き換えられること)。どちらも受け入れている。

`environment: production` を使う job は `deploy` の1つだけにする。分けると、承認が job の数だけ要る。

## リリース

次のバージョンと、変更点の文面は、`tools/release` がコミットから作る。上げ方は、デプロイを始めるときに選ぶ。

- `auto`: コミットの種類で決まる。壊れる変更（`!` など）があれば major、`feat` があれば minor、`fix` か `perf` だけなら patch
- `major`・`minor`・`patch`: 選んだとおりに上げる

`release` の job は、次の順で動く。

1. `CHANGELOG.md` を書き換える PR を作る
2. GitHub の Release を作る。`v*` のタグも、このとき付く

- **PR を先に作る。** そのあとで落ちても、開いた PR が次のデプロイを止めるので、気づける。PR を作る前に落ちると、何も止まらない
- **落ちたら、必ず動かし直す。** できた所は飛ばして、続きから進む（[deploy.md](../runbooks/deploy.md#release-が途中で失敗したとき)）。直らないときだけ、[手で作る](../runbooks/release.md#release-を手で作る)
- **書き込みの権限は、リリース専用の GitHub App だけが持つ。** この権限を持つ job では、npm のパッケージを1つも入れない。汚れた依存に、権限を使わせないため

## 依存の更新

依存のバージョンはすべて固定し、更新は PR で受け取る。自動ではマージしない。

| 対象                                                    | 固定している所                     | 更新                           |
| ------------------------------------------------------- | ---------------------------------- | ------------------------------ |
| npm のパッケージ                                        | `package.json` と `pnpm-lock.yaml` | Dependabot が週に1回 PR にする |
| workflow が使う action                                  | `uses:` と `actions.lock`          | 同じ                           |
| node や pnpm などの道具と、mise 本体、`gh-actions-lock` | `.mise.toml` と workflow           | Renovate が週に1回 PR にする   |
| MCP のサーバー                                          | `.mcp.json`                        | 手で上げる                     |

- **公開から数日待って入れる。** 乗っ取られたパッケージは、たいてい数日のうちに見つかって消されるため。pnpm にも、公開直後のバージョンを断る仕組みがある。`pnpm-workspace.yaml` で弱めない
- **同じものを、2つの道具で上げない。** Dependabot が読めないものだけを Renovate に任せる（[ADR 0020](../adr/0020-update-pinned-tools-with-renovate.md)）
- **よく壊れるものは、別の PR に分ける。** ほかの更新まで一緒に止まらないようにするため（`.github/dependabot.yml`、`.github/renovate.json`）

更新の PR で読むこと、手で上げる手順、落ちたときの直し方は、[dependencies.md](../runbooks/dependencies.md) にある。

### action の固定

action のタグは、作った人があとから別のコミットへ動かせる。そこで、どのコミットを使うかを `.github/workflows/actions.lock` に書いておく。このファイルは `gh actions-lock` が作るので、手で直さない。

GitHub は、lock が古いコミットにすり替えられていても、そのまま動かすことがある。だから `ci` の中で `gh actions-lock --verify` を動かし、上流と合っているかを確かめる。

### 依存の定期チェック

`audit.yaml` が、本番に入る依存に知られた脆弱性がないかを、週に1回調べる。落ちたら [dependencies.md](../runbooks/dependencies.md#audit-が落ちたとき) の順で決める。使っていない機能の脆弱性だけは、`pnpm-workspace.yaml` の `audit.ignore` に足し、理由をこの表に書く。

| 見ない知らせ                             | 届く経路                                                                                                           | 見ない理由                                                                                                                                                     | 外す条件                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| GHSA-67mh-4wv8-2f99（esbuild、moderate） | `better-auth` の peer の `drizzle-kit` → `@esbuild-kit/esm-loader` → `@esbuild-kit/core-utils` → `esbuild` 0.18.20 | esbuild の開発サーバーが、どのサイトからの要求にも答える穴。drizzle-kit は手元で `db:generate` のときに動くだけで、開発サーバーは使わない。Worker にも入らない | `pnpm why esbuild --prod -r` に、0.25.0 より古いバージョンが出なくなったとき |

## ログ

Cloudflare が、要求ごとの記録（Workers Logs）を残す。アプリは、自分ではログをほとんど書かない。書くときも決まった項目だけにし、秘密、名前、メッセージの中身は書かない。

IP アドレスは Cloudflare の記録に残り、それだけを消す設定はない（[logs.md](../runbooks/logs.md#ログに残るもの残らないもの)）。

## 設定と workflow のテスト

`tools/docs-check` は、設定と workflow のうち、壊れても気づきにくく、害の大きいものだけを確かめる。たとえば、トークンを渡す step が増えていないか、必須のチェックの名前が合っているか。

間隔や時間のような値と、文書は確かめない。見出しやファイルの名前を変えたら、`git grep` でリンクを探して直す。
