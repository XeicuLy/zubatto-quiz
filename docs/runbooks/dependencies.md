# 依存の更新

npm のパッケージ、workflow の action、手元と CI で使う道具のバージョンを上げる。週に1回届く Dependabot と Renovate の PR を読むとき、手で上げるとき、`ci` や `audit` が落ちたときに使う。

なぜ固定しているかは、[operations.md の「依存の更新」](../architecture/operations.md#依存の更新)にある。

どの PR も、題名を日本語に直してからマージする（例: `chore: minor と patch の依存を更新する`）。題名がそのまま `main` のコミットになり、英語のままでもチェックは通ってしまうため。

## Dependabot の PR を読む

すぐ本番に出したい脆弱性の修正なら、題名を `chore:` から `fix:` に変える。`chore:` のままでは、バージョンが上がらず、デプロイが「上げるものがない」で止まる。

### action の PR

1. `actions.lock` の差分で、`ref` と `commit` が、更新した action の分だけ変わっていることを見る。`owner_id` か `repo_id` が変わっていたら、リポジトリの持ち主が変わったかもしれないので、マージしない
2. `deploy.yaml` で使う action なら、上流のリリースノートを読む。`deploy.yaml` は PR では動かないので、チェックが通っても、動くかは確かめられていない

### npm の PR

1. `pnpm-workspace.yaml` が変わっていないことを見る。`minimumReleaseAgeExclude` が足されていたら、マージせずに1日以上待ち、PR に `@dependabot recreate` とコメントして作り直す
2. グループごとに、次を見る

   | PR               | 見ること                                                                                                                                                                                        |
   | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `cloudflare`     | `tsc` が落ちたら、新しい型に合わせてコードを直す                                                                                                                                                |
   | `oxc`            | `fmt:check` が落ちたら、`pnpm run fmt` の差分をコミットする。`lint` が落ちたら、新しいルールの違反を直す                                                                                        |
   | `react-compiler` | 下のコマンドで、`oxc-transform-react` が使える範囲に入っているかを見る。外れても `ci` は落ちない。外れていたら、範囲に入るバージョンに手で直すか、`@vitejs/plugin-react` の次のバージョンを待つ |
   | `changelogen`    | minor でも作りが変わる（0.x のため）。使っている関数の変化と `@deprecated` を見る                                                                                                               |
   | major            | 上流のリリースノートを読む。`react` や `tailwindcss` は、テストが通っても見た目が変わることがある                                                                                               |

```sh
npm view @vitejs/plugin-react peerDependencies
```

`ci` は最初に落ちた所で止まる。直して push したら、残りの確認が通るまで見る。

PR のブランチに手で push すると、Dependabot は自動で rebase しなくなる。`pnpm-lock.yaml` を変えるほかの PR より、先にマージする。

## Renovate の PR を読む

App はコードと workflow に書き込めるので、`ci` が通っていても、マージの前に差分を読む。乗っ取られた App は、中身を空にした `ci` を成功させることもできる（[ADR 0020](../adr/0020-update-pinned-tools-with-renovate.md)）。

1. 差分が、バージョンの行だけであることを見る。`.github/workflows/` でほかの行が変わっていたら、マージしない
2. コミットの作者が、`renovate[bot]` か、自分で足した覚えのあるものだけであることを見る。自分の PR に、覚えのないコミットが足されていないかも見る

   ```sh
   gh pr view <PR の番号> --json commits --jq '.commits[] | "\(.oid[0:7]) \(.authors[].login) \(.messageHeadline)"'
   ```

3. PR ごとに、次を見る

   | PR                                      | 見ること                                                                                                                                                                                                                                                                         |
   | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `.mise.toml` の道具                     | 上流のリリースノート。マージしたら、手元で `make setup` を動かす                                                                                                                                                                                                                 |
   | mise 本体                               | すべての workflow が同じバージョンになっていること。`deploy` での動きは PR では確かめられないので、次のデプロイで見る                                                                                                                                                            |
   | `gh-actions-lock`（mise 本体と同じ PR） | `ci.yaml` とこの手順書の両方が上がっていること。リリースノートで、`actions.lock` の形が変わっていないこと。マージしたら、手元の拡張を `gh extension remove actions-lock` で外し、[action](#action) の手順1で入れ直す（`--force` で上書きすると、`--pin` のバージョンにならない） |
   | MCP と Swagger UI                       | `ci` では動きを確かめきれないので、PR のブランチを手元で動かす。Claude Code の `/mcp` で3つともつながるか、`make dev` で `/api/docs` が開くか。serena は起動のしかたが変わることがあるので、上流の Claude Code の設定の例も読む                                                  |
   | node の major（LTS だけ）               | `@types/node` も同じ major にそろえる（Dependabot では止めてある）。同じ PR のブランチで上げる                                                                                                                                                                                   |
   | pnpm の major                           | Dependabot が、その major の `pnpm-lock.yaml` を書けるか。書けないと、npm の更新の PR が届かなくなる                                                                                                                                                                             |

次の月曜を待たずに作り直したいときは、PR の本文か、Issue の一覧にある Dependency Dashboard のチェックを入れる。

- **手で足したコミットは、作り直すと消える。** node の major の PR なら、`@types/node` のコミットを足し直す
- **Dashboard の「Pending Status Checks」の欄は、チェックを入れない。** 公開から日が浅く、待っているバージョンが並ぶ欄で、入れると待たずに PR になる

## 手で上げる

どれも、公開から3日以上たったバージョンを選び、リリースノートを読んでから上げる。

### npm のパッケージ

Dependabot を待てないものだけを、名前とバージョンを指定して上げる。`pnpm update -L` は使わない。わざと止めているもの（`typescript` など）まで、公開直後の最新になる。

```sh
pnpm outdated -r
pnpm -r update zod@4.6.7
```

### action

action を足すとき、workflow のファイルを足すときも同じ。

1. 拡張を入れる（初回だけ）。バージョンは `ci.yaml` とそろえる

   ```sh
   gh extension install github/gh-actions-lock --pin v0.4.1
   ```

2. `uses:` を、全桁のタグ（`actions/checkout@v7.0.1`）で書く。`v7` のような短いタグやブランチは使わない
3. lock を作り直し、差分を読む。ファイルは指定せず、いつもフォルダー全体で動かす

   ```sh
   gh actions-lock
   git diff .github/workflows/
   ```

4. workflow と lock を、一緒にコミットする

### node や pnpm などの道具

Renovate を待てないときだけ。`.mise.toml` のバージョンを直し、`make setup` で入れ直す。見ることは [Renovate の PR](#renovate-の-pr-を読む)と同じ。

### mise

Renovate を待てないときだけ。`mise-action` の `with.version` を、すべての workflow で同じバージョンに直す。`ci` と `e2e` が通ることは PR で分かる。`deploy` での動きは、次のデプロイで見る。

### MCP のサーバー

バージョンは全桁で書く（npx は `名前@x.y.z`、uvx は `名前==x.y.z`）。`@latest` や git の参照にすると、レビューしていないコードが手元で動く。サーバーが中で使うパッケージまでは固定できず、これは受け入れている。

serena には `--python` も書く。書かないと、uv が選んだ新しい Python に serena が対応しておらず、起動できないことがある。serena が対応する Python は、PyPI の `Requires: Python` で分かる。

サーバーを足すときか、Renovate を待てないときに、`.mcp.json` を直す。確かめることは [Renovate の PR](#renovate-の-pr-を読む)と同じ。

## `ci` が落ちたとき

| 落ち方                                                                        | 直し方                                                                            |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `Install gh-actions-lock` か `Verify actions.lock` が、通信のエラーか時間切れ | `gh run rerun <run の ID> --failed` で動かし直す                                  |
| run が `startup_failure` になり、`ci` のチェックが付かない                    | 手元で `gh actions-lock --verify` を動かして、理由を読む。多くは次の行と同じ      |
| `Ref changed`・`Not pinned`・`Unused lockfile entry`                          | `uses:` と lock がずれている。[action](#action) の手順で lock を作り直す          |
| `tag-commit-mismatch`・`unreachable-pin`                                      | [lock と上流が合わないとき](#lock-と上流が合わないとき)へ。そのまま受け入れない   |
| `ci-workflow.test.ts` の `usesThatVerifyMisses`                               | `uses:` を全桁のタグに直す。`docker://` と、外部の再利用する workflow は使わない  |
| `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`                                      | 名前の出たバージョンが、公開から1日たつのを待って動かし直す。除外の設定は足さない |

`main` でも同じ表で直す。上流がタグを動かすと、こちらが何も変えなくても `main` の `ci` が落ち、デプロイも止まる。

### lock と上流が合わないとき

タグが動かされたか、上流の履歴が書き直されたか、lock が書き換えられた。乗っ取りかもしれないので、理由が分かるまで受け入れない。

1. `main` の lock と比べる。書き換えられていたら、`main` のものに戻す
2. 上流のリリースノートと履歴を読み、コミットが変わった理由を確かめる。`tag-commit-mismatch` なら、2つのコミットの差も読む。理由の説明がつかなければ、受け入れない
3. 問題がなければ受け入れ、差分を読む。どちらのオプションも、workflow の中では使わない

   | 出たもの              | 受け入れるオプション             |
   | --------------------- | -------------------------------- |
   | `tag-commit-mismatch` | `gh actions-lock --relock`       |
   | `unreachable-pin`     | `gh actions-lock --accept-moved` |

## `audit` が落ちたとき

本番に入る依存に、知られた脆弱性が見つかった。

```mermaid
flowchart TB
  A["ログの More info と Paths を読む"] --> B{"直ったバージョンが<br/>あるか"}
  B -->|はい| C["上げて、fix: でマージし、<br/>デプロイする"]
  B -->|いいえ| D{"問題の機能を<br/>使っているか"}
  D -->|いいえ| E["audit.ignore に足し、<br/>理由を表に書く"]
  D -->|はい| F["使い方か依存を替える<br/>Issue を作る"]
```

- `fix:` とデプロイが要るのは、本番の Worker に入る依存のとき。Dependabot の PR が来るなら、それを待ってもよい
- 直ったバージョンがあっても、上の依存が古いものを持ち続けて上げられないときは、「いいえ」に進む
- `audit.ignore` は `pnpm-workspace.yaml` にある。理由と外す条件を、同じ PR で[依存の定期チェックの表](../architecture/operations.md#依存の定期チェック)に書く
- Issue を作ったときは、[脅威モデル](../security/threat-model.md)の「これから入れる守り」にも行を足す。`audit.ignore` には足さない。直るまで毎週落ち続けるのが、残っていることの知らせになる

直したら、動かし直して通ることを確かめる。

```sh
gh workflow run audit.yaml
```

落ちた知らせは、`audit.yaml` の予定を最後に書き換えた人に、GitHub の通知の設定（Actions）に従って届く。リポジトリに60日動きがないと、予定の実行は止まる。次で戻す。

```sh
gh workflow enable audit.yaml
```
