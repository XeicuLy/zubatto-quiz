# ルールセット（main と v\* のタグ）

main のルールセットを変えるとき、一時的に止めるとき、リポジトリを作り直したとき、打ち間違えたタグを消すときに使う。ルールセットは、リポジトリの Settings → Rules → Rulesets にある（classic のブランチ保護は使わない）。

| 名前                                      | 守ること                                                   | 正本                                                 |
| ----------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| main                                      | CI が通らないと、main にマージできない                     | [main-ruleset.json](main-ruleset.json)               |
| [main の承認](#main-の承認のルールセット) | 自分のほかが作った PR は、自分が承認しないとマージできない | [main-review-ruleset.json](main-review-ruleset.json) |
| [`v*` のタグ](#v-のタグのルールセット)    | `v*` のタグを、リリースの App だけが作れる                 | [release-tag-ruleset.json](release-tag-ruleset.json) |

どれも、正本の JSON を `gh api` に渡せば一から作り直せる。main に当てた2つは重なって効き、どちらも満たさないとマージできない。

## 何を決めているか

| 項目                                                 | 値                                                    | なぜ                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 対象                                                 | 既定のブランチ（`~DEFAULT_BRANCH`）                   | main の名前を変えても、そのまま効く                                                                                                                                                                                                                                                                                                                                  |
| 削除の禁止（`deletion`）                             | あり                                                  | main を消せないようにする                                                                                                                                                                                                                                                                                                                                            |
| force push の禁止（`non_fast_forward`）              | あり                                                  | main の履歴を書き換えられないようにする                                                                                                                                                                                                                                                                                                                              |
| PR 必須（`pull_request`）                            | 承認は0件                                             | 承認は、例外を持つ[もう1つのルールセット](#main-の承認のルールセット)で求める。直接 push はできない                                                                                                                                                                                                                                                                  |
| マージの方法                                         | squash だけ                                           | PR 1つが main の1コミットになり、その題名が CHANGELOG の1行になる（[release.md](release.md)）                                                                                                                                                                                                                                                                        |
| CodeQL（`code_scanning`）                            | セキュリティの警告は high 以上、ほかは error で止める |                                                                                                                                                                                                                                                                                                                                                                      |
| Code Quality（`code_quality`）                       | error で止める                                        |                                                                                                                                                                                                                                                                                                                                                                      |
| 必須のステータスチェック（`required_status_checks`） | `ci`・`e2e`・`pr-title`                               | `ci` と `e2e`（通しの E2E）は `.github/workflows/ci.yaml`、`pr-title`（PR の題名の確認）は `pr-title.yaml` の job 名。どれも main への push でも動かす。デプロイの `verify-ci` が main のコミットで探すため。`storybook.yaml` の `storybook` と `audit.yaml` の `audit` は入れない（[operations.md の「ルールセット」](../architecture/operations.md#ルールセット)） |
| チェックを送ってよいアプリ（`integration_id`）       | `15368`                                               | GitHub Actions のアプリの ID。ほかの仕組みが同じ名前で成功を送ってきても、必須のチェックの結果として使わない                                                                                                                                                                                                                                                         |
| strict（main に追いついていることを求める）          | なし                                                  | 1人で開発しているので、PR を出すたびに main を取り込み直す手間を省く                                                                                                                                                                                                                                                                                                 |
| bypass                                               | なし                                                  | admin も例外にしない。CI が通らない PR は、誰もマージできない。ここに例外を足すと、必須のチェックまで飛ばせてしまう                                                                                                                                                                                                                                                  |

## 今の設定を見る

```sh
gh api repos/XeicuLy/zubatto-quiz/rulesets
gh api repos/XeicuLy/zubatto-quiz/rulesets/<id>
```

一覧の `id` を2つ目のコマンドに入れる。同じ名前のルールセットの正本の JSON と見比べて、違っていたらどちらかを直す。

## 一から作り直す

ここは main のルールセットの手順。承認のルールセットは[下の「承認のルールセットを作る」](#承認のルールセットを作る)、タグのルールセットは[下の「タグのルールセットを作る」](#タグのルールセットを作る)で作る。

リポジトリを作り直したときや、ルールセットを消してしまったときは、リポジトリのいちばん上で次を実行する。

```sh
gh api -X POST repos/XeicuLy/zubatto-quiz/rulesets --input docs/runbooks/main-ruleset.json
```

- `main-ruleset.json` には、`id`・`_links`・`created_at` など、GitHub が付ける項目を入れていない。入っていると作れないので、`gh api` で取り出した JSON から写すときは、これらを消す
- 作ったら、適当な PR で `ci`・`e2e`・`pr-title` が必須のチェックとして表示され、通るまでマージのボタンが押せないことを確かめる

## 設定を変える

下のコマンドは main のルールセットの例。ほかの2つを変えるときは、`<id>` と JSON のファイル名の両方を、そのルールセットのものに替える。片方だけ替えると、別のルールセットの中身で上書きしてしまう。

画面かコマンドで変えたら、`main-ruleset.json` も同じにそろえる。今の設定から、GitHub が付ける項目を除いて書き出せる。

```sh
gh api repos/XeicuLy/zubatto-quiz/rulesets/<id> \
  | jq '{name, target, enforcement, conditions, rules, bypass_actors}' > docs/runbooks/main-ruleset.json
pnpm run fmt   # jq の出力は oxfmt の形と違うので、整えないと fmt:check が落ちる
```

先に `main-ruleset.json` を直したとき（必須のチェックを足すなど）は、その PR をマージしたあとで、今のルールセットに当てる。マージの前に当てると、まだ新しい job を持たないほかの PR が、来ないチェックを待ってマージできなくなる。

```sh
gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> --input docs/runbooks/main-ruleset.json
```

当てたら、`gh api repos/XeicuLy/zubatto-quiz/rulesets/<id> --jq '.rules[] | select(.type == "required_status_checks") | .parameters.required_status_checks'` で、必須のチェックが `main-ruleset.json` と同じになったことを確かめる。

### 必須のチェックの job 名を変えるとき

必須のチェックの名前は、job の表示名で決まる。表示名は `jobs.<job_id>.name` があればその値、なければ job ID（今は `ci`・`e2e`・`pr-title`）になる。workflow の job ID や `name:` だけを変えると、その名前のチェックがいつまでも来ないので、どの PR もマージできなくなる。job 名を変えるときは、同じ PR で次の両方を行う。

1. ルールセットの必須のチェックの名前を、新しい job 名に変える
2. `main-ruleset.json` の `context` も同じ名前にする

`main-ruleset.json` の名前が `.github/workflows/` のどの job の表示名とも合わないとき、2つの workflow の job が同じ名前のとき、その workflow が main への PR と push の両方で動かないときは、`tools/docs-check` のテストが落ちる。テストは名前を決め打ちしていないので、テストを直す必要はない。

## CI が壊れて直せないとき

bypass がないので、CI が通らないと、CI を直す PR もマージできない。GitHub Actions の障害などで、どうしても通せないときだけ、main のルールセットを一時的に止める。`<id>` には、名前が `main` のものを入れる。

```sh
# 止める
gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> -f enforcement=disabled
# PR をマージしたら、すぐに戻す
gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> -f enforcement=active
```

- 止めている間は、force push や main の削除も防げない。マージが終わったらすぐに戻す
- 戻したら、`gh api repos/XeicuLy/zubatto-quiz/rulesets/<id> --jq .enforcement` が `active` になっていることを確かめる

## main の承認のルールセット

コードと pull request に書き込める App（リリースの App や Renovate）は、必須のチェックさえ通れば、自分で PR を作って自分でマージできてしまう。App が乗っ取られても main に入らないように、コードオーナー（自分）の承認を求める。

### 承認のルールセットで決めていること

| 項目                                                  | 値                                  | なぜ                                                                                      |
| ----------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------- |
| 対象                                                  | 既定のブランチ（`~DEFAULT_BRANCH`） | main のルールセットと同じ                                                                 |
| 承認                                                  | コードオーナーの承認を1件           | [CODEOWNERS](../../.github/CODEOWNERS) で、すべてのファイルの持ち主を自分にしている       |
| 前の承認の取り消し（`dismiss_stale_reviews_on_push`） | あり                                | 承認したあとに App がコミットを足しても、承認し直すまでマージできない                     |
| マージの方法                                          | squash だけ                         | main のルールセットと同じ                                                                 |
| bypass                                                | 自分だけ（`User`・`exempt`）        | PR を作った本人は自分の PR を承認できない。例外にしないと、自分の PR がマージできなくなる |

- `actor_id` は自分の数値の ID で、`gh api user --jq .id` で読める
- 自分の `gh` で動くものは、手元のエージェントも含めて例外になる。App や bot の PR も、承認を押さずにマージできてしまうので、差分を読んでからマージする
- 自分の PR でも、マージの前に、覚えのないコミットがないかを見る。App は、ほかの人の PR のブランチにもコミットを足せる。スタックした PR は、上をマージすると下の PR も一緒に入るので、下の PR も見る
- App を自分の GitHub アカウントで認可すると、App が自分として操作でき、この例外に入ってしまう。Mend の Developer Portal にはログインしない

### 承認のルールセットを作る

`.github/CODEOWNERS` が main に入ってから作る。はじめは例外を空にして、止まることを先に見る。例外があると、自分には止まって見えず、効いているかが分からない。

```sh
jq '.bypass_actors = []' docs/runbooks/main-review-ruleset.json | gh api -X POST repos/XeicuLy/zubatto-quiz/rulesets --input - --jq .id
gh api repos/XeicuLy/zubatto-quiz/codeowners/errors --jq '.errors | length'
```

1つ目の出力が、このルールセットの `id`。2つ目は `0` ならよい（CODEOWNERS に書き間違いがない）。

1. CI が通っていて承認のない、App か bot の PR（CHANGELOG の PR など）がマージできないことを見る。`BLOCKED` と `REVIEW_REQUIRED` が出ればよい。自分の PR では確かめられない。コードオーナーでない App の承認が1件あるだけで通ってしまう

   ```sh
   gh pr view <番号> --json mergeStateStatus,reviewDecision
   ```

2. 自分を例外に入れ、同じ PR がマージできることを見る（PR の画面でマージのボタンが押せる）

   ```sh
   gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> --input docs/runbooks/main-review-ruleset.json --jq .bypass_actors
   ```

3. CI が落ちている PR は、自分でもマージできないことを見る
4. [dashboard-settings.md の「ルールセットが JSON と同じか」](dashboard-settings.md#ルールセットが-json-と同じか)で、3つとも `同じ` になることを確かめる。リポジトリを作り直している途中なら、`release-tags` はまだなくてよい
5. [脅威モデル](../security/threat-model.md#これから入れる守り)の「これから入れる守り」にあるこの守りの行を、確かめた日付を付けて「確かめた守り」へ移す

### 承認のルールセットを止める

例外がうまく効かず、自分の PR までマージできなくなったときは、このルールセットだけを止める。main のルールセットは止めないので、CI の必須のチェックは効いたままになる。

```sh
gh api repos/XeicuLy/zubatto-quiz/rulesets --jq '.[] | select(.name == "main-review") | .id'
# 止める
gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> -f enforcement=disabled
# 直したら戻す
gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> -f enforcement=active
```

- 止めている間は、App が承認なしに main へマージできる。Renovate を入れたあとで長く止めるなら、先に App を止める（[Applications](https://github.com/settings/installations) の Suspend）
- 戻したら、`gh api repos/XeicuLy/zubatto-quiz/rulesets/<id> --jq .enforcement` が `active` になっていることを確かめる

## v\* のタグのルールセット

`v*` のタグは、本番への入口になる。production の Environment は `v*` のタグからのデプロイを許しているので（[deploy.md](deploy.md#github-の-environmentproductionを作る)）、誰でもタグを打てると、好きなコミットに `v*` を打ち、そのタグの上で deploy.yaml を動かして本番に出せてしまう。タグを作れるのを App だけにすれば、タグは「deploy.yaml がデプロイに成功した」あとの `release` でしかできない。

### タグのルールセットで決めていること

| 項目                     | 値                                             | なぜ                                                                                                                              |
| ------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 対象                     | `refs/tags/v*`                                 | 版のタグだけを守る。`*` は `/` をまたがない                                                                                       |
| 作成の禁止（`creation`） | あり                                           | 人が好きなコミットに `v*` を打てないようにする                                                                                    |
| 更新の禁止（`update`）   | あり                                           | 今あるタグを別のコミットへ付け直せないようにする。付け直すと、同じ版の名前で別のコードが本番に出る                                |
| 削除の禁止（`deletion`） | あり                                           | 消してから同じ名前で打ち直す道もふさぐ                                                                                            |
| bypass                   | リリースの App だけ（`Integration`・`always`） | deploy.yaml の `release` が、この App の token で Release を作り、そのときタグも作る。bypass したことは監査ログに残る（`always`） |

- `actor_id` は App の **App ID**（数字）。Client ID（`Iv` で始まる文字列）ではない。App ID は App の設定画面（`https://github.com/settings/apps/<App の名前>`）の About に出る。非公開の App なので、`gh api apps/<App の名前>` では読めない
- 作る前からある `v1.0.0` などのタグは、そのまま残る。作ったあとは、それらも動かせず消せなくなる

### タグのルールセットを作る

リポジトリを作り直したときや、App を作り直したとき（App ID が変わる）は、先に `release-tag-ruleset.json` の `actor_id` を新しい App ID にしてから作る。production に `v*` を許す（[deploy.md](deploy.md#github-の-environmentproductionを作る)）より**前に**作る。逆の順だと、その間は誰でもタグを打って本番に出せる。

```sh
gh api -X POST repos/XeicuLy/zubatto-quiz/rulesets --input docs/runbooks/release-tag-ruleset.json
```

作ったら、名前・対象・ルール・bypass を確かめる。`id` は、下の止め方でも使う。

```sh
gh api repos/XeicuLy/zubatto-quiz/rulesets --jq '.[] | select(.name == "release-tags") | .id'
gh api repos/XeicuLy/zubatto-quiz/rulesets/<id> \
  --jq '{enforcement, target, include: .conditions.ref_name.include, rules: [.rules[].type], bypass: [.bypass_actors[] | {actor_id, actor_type, bypass_mode}]}'
```

`enforcement` が `active`、`target` が `tag`、`include` が `["refs/tags/v*"]`、`rules` が `creation`・`update`・`deletion`、`bypass` が App ID の `Integration` 1つだけになっていればよい。設定を画面やコマンドで変えたときは、main のルールセットと同じく（[上の「設定を変える」](#設定を変える)）、`release-tag-ruleset.json` もそろえる。

- `update` のルールには `parameters` を付けない。API のドキュメントでは `update_allows_fetch_and_merge` が必須と書かれているが、タグのルールセットでは付けても受け付けたうえで捨てられ、書き出した設定と合わなくなる
- `tools/docs-check` のテストは、対象が `v*` のタグだけであること、3つの禁止がそろっていること（`parameters` がないことも）、bypass が App 1つだけであることを確かめる。App ID の値そのものは確かめないので、作り直したときは自分で見比べる
- App ID が違っていると、`release` がタグを作れず、Release もできない（[release.md の「失敗したとき」](release.md#失敗したとき)）

### 打ち間違えたタグを消す

bypass は App だけなので、admin でも `v*` のタグを消せない。違う版のタグができてしまったときなど、どうしても消すときだけ、ルールセットを一時的に止める。

```sh
# 止める
gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> -f enforcement=disabled
# Release とタグを消す
gh release delete <タグ> --cleanup-tag --yes
# すぐに戻す
gh api -X PUT repos/XeicuLy/zubatto-quiz/rulesets/<id> -f enforcement=active
```

- 止めている間は、誰でも `v*` のタグを打てる。production は `v*` のタグからのデプロイを許しているので、止めている間は本番への入口が開いている。消したらすぐに戻す
- 戻したら、`gh api repos/XeicuLy/zubatto-quiz/rulesets/<id> --jq .enforcement` が `active` になっていることを確かめる
