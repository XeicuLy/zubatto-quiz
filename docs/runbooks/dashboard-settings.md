# 画面にしか無い設定を確かめる

守りのうち、GitHub と Cloudflare の画面にしか無いものは、コードにもテストにも出てこない。誰かが変えても、CI は落ちない。この手順書で、次のときに上から順に確かめる。

- 年に1回（[secret-rotation.md](secret-rotation.md) と同じ日）
- アカウントが奪われた疑いがあるとき（[incident.md](incident.md)）
- リポジトリや Cloudflare のアカウントを作り直したとき

確かめるコマンドは、どれも読むだけで、設定は変えない。変えるコマンドは、終わりの[「違っていたときに直す」](#違っていたときに直す)にだけ置く。「こう出れば正しい」と違ったら、なぜ変わったかを先に考える。自分で変えた覚えがなければ、[incident.md の「開発者の GitHub のアカウントが奪われた」](incident.md#開発者の-github-のアカウントが奪われた)へ進む。

## GitHub: コマンドで確かめるもの

リポジトリのいちばん上で実行する。読むのに管理者の権限が要るものがあるので、自分のアカウントで `gh auth login` しておく。

### ルールセットが JSON と同じか

```sh
gh api repos/XeicuLy/zubatto-quiz/rulesets --jq '.[].name'
for pair in main:main-ruleset.json main-review:main-review-ruleset.json release-tags:release-tag-ruleset.json; do
  name=${pair%%:*} file=${pair#*:}
  id=$(gh api repos/XeicuLy/zubatto-quiz/rulesets --jq ".[] | select(.name == \"$name\") | .id")
  diff <(gh api "repos/XeicuLy/zubatto-quiz/rulesets/$id" | jq -S '{name, target, enforcement, conditions, rules, bypass_actors}') <(jq -S . "docs/runbooks/$file") && echo "$name: 同じ"
done
```

**こう出れば正しい**: はじめに `main`・`main-review`・`release-tags` の3つの名前だけが並び（順は問わない）、続けて `main: 同じ`・`main-review: 同じ`・`release-tags: 同じ` の3行が出る。差が出たら、`<` の行が GitHub、`>` の行が JSON。直し方は [branch-protection.md の「設定を変える」](branch-protection.md#設定を変える)。

### 自動マージ

```sh
gh api repos/XeicuLy/zubatto-quiz --jq .allow_auto_merge
```

**こう出れば正しい**: `false`。`true` だと、チェックがそろった PR を GitHub が自動でマージする予約ができる。戻すのは、Settings → General → Pull Requests の「Allow auto-merge」。

### Environment

```sh
gh api repos/XeicuLy/zubatto-quiz/environments --jq '.environments[] | {name, can_admins_bypass, rules: [.protection_rules[].type], reviewers: [.protection_rules[] | select(.type == "required_reviewers") | .reviewers[].reviewer.login], prevent_self_review: [.protection_rules[] | select(.type == "required_reviewers") | .prevent_self_review]}'
```

**こう出れば正しい**: `production` と `release` の2つだけがあり、次のとおり。

| 項目                  | `production`                               | `release`       |
| --------------------- | ------------------------------------------ | --------------- |
| `can_admins_bypass`   | `false`                                    | `false`         |
| `rules`               | `branch_policy` と `required_reviewers`    | `branch_policy` |
| `reviewers`           | 自分のログイン名だけ                       | 空              |
| `prevent_self_review` | `[false]`（`true` だと自分で承認できない） | 空              |

```sh
gh api repos/XeicuLy/zubatto-quiz/environments/production/deployment-branch-policies --jq '.branch_policies[] | "\(.type) \(.name)"'
gh api repos/XeicuLy/zubatto-quiz/environments/release/deployment-branch-policies --jq '.branch_policies[] | "\(.type) \(.name)"'
```

**こう出れば正しい**: 1つ目は `branch main` と `tag v*` の2行だけ。2つ目は `branch main` の1行だけ。

```sh
gh secret list
gh secret list --env production
gh secret list --env release
```

**こう出れば正しい**: 1つ目は何も出ない（リポジトリの secret には何も置かない）。2つ目は `CLOUDFLARE_ACCOUNT_ID` と `CLOUDFLARE_API_TOKEN`、3つ目は `RELEASE_APP_PRIVATE_KEY` だけ。日付は、最後に入れた日。

直し方は [deploy.md](deploy.md#github-の-environmentproductionを作る)と [release.md](release.md#2-environment-release-を作りmain-だけに絞る)。

### Actions

```sh
gh api repos/XeicuLy/zubatto-quiz/actions/permissions/fork-pr-contributor-approval --jq .approval_policy
```

**こう出れば正しい**: `all_external_contributors`。リポジトリの外の人が fork から出した PR では、こちらが承認するまで、毎回 Actions が動かない。`first_time_contributors` だと、一度マージされた人の PR は承認なしで動く。直し方は[下](#fork-の-pr-の承認)。

```sh
gh api repos/XeicuLy/zubatto-quiz/actions/permissions/workflow
```

**こう出れば正しい**: `default_workflow_permissions` が `read`、`can_approve_pull_request_reviews` が `false`。workflow に `permissions` を書き忘れても、`GITHUB_TOKEN` は読み取りだけになる。

### secret scanning と push protection

```sh
gh api repos/XeicuLy/zubatto-quiz --jq '.security_and_analysis | {secret_scanning: .secret_scanning.status, push_protection: .secret_scanning_push_protection.status}'
gh api 'repos/XeicuLy/zubatto-quiz/secret-scanning/alerts?state=open' --jq length
```

**こう出れば正しい**: どちらも `enabled` で、2つ目は `0`。`0` でなければ、まだ片づけていない secret がリポジトリに入っている。[incident.md の「secret が漏れた」](incident.md#secret-が漏れた)へ進む。

### CodeQL の default setup

```sh
gh api repos/XeicuLy/zubatto-quiz/code-scanning/default-setup --jq '{state, languages, schedule}'
gh api 'repos/XeicuLy/zubatto-quiz/code-scanning/alerts?state=open' --jq length
```

**こう出れば正しい**: `state` が `configured`、`languages` に `actions` と `javascript-typescript` があり、`schedule` が `weekly`。2つ目は `0`。`0` でなければ、リポジトリの Security → Code scanning で中身を見る。

### Dependabot の知らせと、自動の修正の PR

```sh
gh api repos/XeicuLy/zubatto-quiz/vulnerability-alerts --silent && echo on
gh api repos/XeicuLy/zubatto-quiz/automated-security-fixes --jq .enabled
```

**こう出れば正しい**: `on` と `false`。知らせ（alerts）は受け取り、自動の修正の PR（security updates）は切っておく。自動の PR は、公開から数日待つ設定（`cooldown`）を通らず、pnpm に断られやすいため。

### 非公開の脆弱性の報告

```sh
gh api repos/XeicuLy/zubatto-quiz/private-vulnerability-reporting --jq .enabled
```

**こう出れば正しい**: `true`。切れていると、[SECURITY.md](../../SECURITY.md) に書いた窓口から報告できない。

### 書き込める人と、外からの入口

```sh
gh api repos/XeicuLy/zubatto-quiz/collaborators --jq '.[] | "\(.login) \(.role_name)"'
gh api repos/XeicuLy/zubatto-quiz/keys --jq length
gh api repos/XeicuLy/zubatto-quiz/hooks --jq length
```

**こう出れば正しい**: 1つ目は自分が `admin` の1行だけ。deploy key（2つ目）と webhook（3つ目）は使っていないので、どちらも `0`。

## GitHub: 画面で確かめるもの

`gh` の今のログインでは読めないので、画面で見る。

| どこ                                                                                                         | こうなっていれば正しい                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Password and authentication](https://github.com/settings/security)                                          | Two-factor authentication が有効。リカバリーコードを、GitHub に入れなくても読める場所に控えてある                                                                                                                                            |
| [Sessions](https://github.com/settings/sessions)                                                             | 自分の端末だけが並ぶ                                                                                                                                                                                                                         |
| [Personal access tokens](https://github.com/settings/tokens) と [SSH keys](https://github.com/settings/keys) | 使っているものだけがある                                                                                                                                                                                                                     |
| [Applications](https://github.com/settings/installations)                                                    | このリポジトリに入っている App が、リリースの App と、自分で入れた覚えのあるものだけ                                                                                                                                                         |
| リリースの App の設定（[GitHub Apps](https://github.com/settings/apps)）の Permissions                       | Repository permissions が、Contents と Pull requests の Read and write と、Metadata の Read-only だけ                                                                                                                                        |
| 同じ App の `key_pairs`                                                                                      | 秘密鍵が1つだけ                                                                                                                                                                                                                              |
| Renovate の App（[Applications](https://github.com/settings/installations) の Renovate → Configure）         | Repository access が Only select repositories で、このリポジトリだけ。Permissions が、[ADR 0020](../adr/0020-update-pinned-tools-with-renovate.md) の Context にある権限より増えていない。増やす依頼が届いていたら、理由を読むまで承認しない |
| [Authorized GitHub Apps](https://github.com/settings/apps/authorizations)                                    | Renovate も Mend もない。あると、App が自分として操作でき、`main` の承認のルールを素通りしうるので、取り消す                                                                                                                                 |

## Cloudflare: コマンドで確かめるもの

`apps/api` で実行する。先に `pnpm exec wrangler login` でログインしておく。

### 画面の Worker の preview URL が閉じているか

`<サブドメイン>` は [github-oauth-apps.md の「本番の URL」](github-oauth-apps.md#本番の-url)で確かめる。

```sh
cd apps/api
host='zubakui-web.<サブドメイン>.workers.dev'
id=$(pnpm exec wrangler deployments list --name zubakui-web --json | jq -r 'sort_by(.created_on) | last | .versions[0].version_id')
curl -s -o /dev/null -w '本番 %{http_code}\n' "https://$host/"
curl -s -o /dev/null -w 'preview %{http_code}\n' "https://${id%%-*}-$host/"
```

**こう出れば正しい**: `本番 200` と `preview 404`。**必ず2つを組で見る。** ない Worker の名前でも同じ 404 が返るので、`<サブドメイン>` を打ち間違えると、preview が開いていても 404 に見える。本番が `200` なら、打ち間違いではない。

`preview 200` なら開いている。[apps/web/wrangler.jsonc](../../apps/web/wrangler.jsonc) の `"preview_urls": false` を確かめ、デプロイし直す。

### API の Worker が外から直接呼べないか

```sh
curl -s -o /dev/null -w 'api %{http_code}\n' "https://$(printf %s "$host" | sed 's/^zubakui-web/zubakui-api/')/api/health"
```

**こう出れば正しい**: `api 404`（上と同じく、本番が `200` のときだけ意味がある）。API の Worker は、画面の Worker からだけ呼ぶ。

### E2E の Worker が残っていないか

```sh
pnpm exec wrangler deployments list --name zubakui-api-e2e
pnpm exec wrangler deployments list --name zubakui-web-e2e
```

**こう出れば正しい**: どちらも `This Worker does not exist on your account. [code: 10007]` という**エラー**になる。デプロイの一覧が出たら、誤って `--env e2e` で出している。API の E2E の入口には、誰でもホストになれるログインがあるので、すぐに消す（[下の「E2E の Worker を消す」](#e2e-の-worker-を消す)）。

### シークレットの名前

```sh
pnpm exec wrangler secret list --env=""
```

**こう出れば正しい**: `BETTER_AUTH_SECRET`・`BETTER_AUTH_URL`・`GITHUB_CLIENT_ID`・`GITHUB_CLIENT_SECRET` の4つだけ。値は出ない。

## Cloudflare: 画面で確かめるもの

画面の名前は、Cloudflare の文書で 2026-12-20 に確かめた。

| どこ                                                    | こうなっていれば正しい                                                                                                                                                                                          |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manage account → Account API tokens                     | ズバクイのトークンは1つだけ。権限が [deploy.md の「Cloudflare の API トークンを作る」](deploy.md#cloudflare-の-api-トークンを作る)のとおりで、期限があり、あと1か月より長く残っている。覚えのないトークンがない |
| My Profile → API Tokens                                 | 使っているものだけがある。デプロイにはアカウントのトークンを使うので、ズバクイの分はない                                                                                                                        |
| My Profile → Authentication                             | Two-Factor Authentication が有効。GitHub など外のアカウントでログインしているときは、そのアカウントが奪われると Cloudflare にも入られるので、そちらの2要素も有効にする                                          |
| My Profile → Sessions                                   | 自分の端末だけが並ぶ                                                                                                                                                                                            |
| My Profile → Access Management → Connected Applications | Wrangler と、自分で許可した覚えのあるものだけ                                                                                                                                                                   |
| Manage account → Members                                | 自分だけ                                                                                                                                                                                                        |
| Workers & Pages の一覧                                  | 覚えのない Worker がない                                                                                                                                                                                        |

## 違っていたときに直す

ここのコマンドは、設定を変える。なぜ変わったかを確かめてから行う。ただし E2E の Worker は、調べる前に消す。

### fork の PR の承認

```sh
gh api -X PUT repos/XeicuLy/zubatto-quiz/actions/permissions/fork-pr-contributor-approval -f approval_policy=all_external_contributors
```

**こう出れば正しい**: [上の「Actions」](#actions)の1つ目のコマンドをもう一度流すと、`all_external_contributors` と出る。

### E2E の Worker を消す

[上の「E2E の Worker が残っていないか」](#e2e-の-worker-が残っていないか)で、デプロイの一覧が出たほうだけを消す。`apps/api` で実行する。

```sh
pnpm exec wrangler delete zubakui-api-e2e
pnpm exec wrangler delete zubakui-web-e2e
```

**こう出れば正しい**: 消す Worker の名前を見てから `y` と答える。上の2つのコマンドをもう一度流すと、どちらも `[code: 10007]` のエラーになる。
