# インシデントの手順

secret が漏れた、アカウントが奪われた、部屋が荒らされている。そういうときに、最初に何をするかを書く。

| 何が起きたか                                                       | 読む節                                                                            |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 部屋に知らない人が入っている、名前や回答で荒らされている           | [荒らされている部屋がある](#荒らされている部屋がある)                             |
| トークン・鍵・Cookie・退避したファイルが、人に見える所に出た       | [secret が漏れた](#secret-が漏れた)                                               |
| ホストの GitHub が奪われた、覚えのない操作がある                   | [ホストのアカウントが奪われた](#ホストのアカウントが奪われた)                     |
| 自分（開発者）の GitHub が奪われた、覚えのないデプロイやタグがある | [開発者の GitHub のアカウントが奪われた](#開発者の-github-のアカウントが奪われた) |
| 自分の Cloudflare が奪われた、覚えのない Worker やトークンがある   | [Cloudflare のアカウントが奪われた](#cloudflare-のアカウントが奪われた)           |
| 外から要求を送り続けられ、無料枠が速く減っている                   | [event-abuse.md](event-abuse.md)                                                  |

どれにも共通すること。

- **順番は、止める → 調べる → 取り替える → 戻す。** 原因が分かるのを待たずに、先に止める
- 本番の最中でも、漏れや乗っ取りはすぐに止める。進行が止まるより、使われ続けるほうが困る。荒らしだけは、部屋の中で片づける
- 気付いた時刻と、したことの時刻を控える。D1 を戻すときは7日以内の時刻が要り、ログも7日で消える
- 公開の Issue や PR には、片づくまで書かない

部屋の荒らしのほかの、おおまかな流れ。細かい順番は場合ごとに違うので、各節の番号に従う（Cloudflare が奪われたときは、D1 を先に戻す）。

```mermaid
flowchart TB
  A["気付いた"] --> B["止める"]
  B --> C["何をされたかを調べる"]
  C --> D{"本番に、覚えのない<br/>コードが出ているか"}
  D -->|はい| E["先に、正しいコードを出す"]
  D -->|いいえ| F["secret を取り替える"]
  E --> F
  F --> G["データを書き換えられていたら<br/>D1 を戻す"]
```

## 止めるための道具

下の節から呼ぶ。`wrangler` のコマンドは `apps/api` で実行し、先に `pnpm exec wrangler login` でログインしておく。`12345` は、その人の GitHub のユーザー ID に置き換える（`gh api users/<GitHub のログイン名> --jq .id`）。

### 1人のホストを締め出す

許可リストの行だけを、**コマンドで**消す。

> 画面の「外す」は使わない。画面から外すと、その人の問題セットも消え、元に戻せない。行だけを消せば、問題セットは残り、次の要求から 401 になり、ログインもできない。

1. 足し直すときのために、行を控える

   ```sh
   pnpm exec wrangler d1 execute DB --remote \
     --command "SELECT github_user_id, note, is_admin FROM host_allowlist WHERE github_user_id = '12345'"
   ```

   **こう出れば正しい**: 1行だけ出る。0行なら、ID が違うか、もう外れている

2. 行を消す

   ```sh
   pnpm exec wrangler d1 execute DB --remote \
     --command "DELETE FROM host_allowlist WHERE github_user_id = '12345'"
   ```

   **こう出れば正しい**: 手順1のコマンドをもう一度流すと、0行になる

管理者でも同じコマンドで締め出せる。印は許可リストの行にあるので、行と一緒に消える。

**開いたままの進行画面は、これでは切れない。** 接続を閉じるのは、画面から外したときだけ。その人が進行中の部屋があれば、閉じるまで進められる。今すぐ止めるには、[host-allowlist.md の「すぐに止めたいとき」](host-allowlist.md#すぐに止めたいとき)のどちらかを行う。

戻すときは、[host-allowlist.md の「コマンドで足す」](host-allowlist.md#コマンドで足す)（管理者なら[「最初の管理者を入れる」](host-allowlist.md#最初の管理者を入れる)）で足し直す。同じ GitHub のアカウントでログインすれば、問題セットは残っている。足し直しても、締め出す前のセッションは使えない。

### 1人のホストのセッションだけを切る

Cookie だけが漏れ、GitHub のアカウントは無事なときに使う。許可リストには残るので、本人はすぐにログインし直せる。

```sh
pnpm exec wrangler d1 execute DB --remote \
  --command "DELETE FROM session WHERE user_id IN (SELECT user_id FROM account WHERE provider_id = 'github' AND account_id = '12345')"
pnpm exec wrangler d1 execute DB --remote \
  --command "SELECT count(*) AS sessions FROM session WHERE user_id IN (SELECT user_id FROM account WHERE provider_id = 'github' AND account_id = '12345')"
```

**こう出れば正しい**: 2つ目の `sessions` が `0`。

**開いたままの進行画面は、これでも切れない。** Cookie を使われて進行画面を開かれていれば、閉じるまで進められる。今すぐ止めるには、[host-allowlist.md の「すぐに止めたいとき」](host-allowlist.md#すぐに止めたいとき)のどちらかを行う。

### すべてのホストのセッションを切る

`BETTER_AUTH_SECRET` を新しい値にする。ログイン Cookie の署名が合わなくなり、全員がログインし直しになる。

```sh
openssl rand -base64 32 | pnpm exec wrangler secret put BETTER_AUTH_SECRET --env=""
```

**こう出れば正しい**: `Success! Uploaded secret BETTER_AUTH_SECRET` と出る。ログインしていたブラウザで `/admin` を開き直すと、`/login` に戻される。

つながったままの進行画面は、閉じるまで使える（[secrets.md](secrets.md#値を変える)）。

### 画面を止める

画面の Worker だけを消す。API の Worker は外から直接呼べないので、これで外からの新しい要求は、すべて届かなくなる。API の Worker とシークレット、D1 と部屋のデータは残る。

```sh
cd ../web
pnpm exec wrangler delete
cd ../api
```

**こう出れば正しい**: 消す Worker の名前が `zubakui-web` であることを見てから `y` と答える。本番の URL を開くと、つながらない（404）。

前から開いていた WebSocket まで切れるかは、確かめていない。進行中の部屋も確実に止めるときは、API の Worker も消す（[stop-and-usage.md](stop-and-usage.md#止める)）。このときは、部屋とシークレットも消える。

戻すときは、止める前に本番に出ていた `v*` タグを出し直す（[deploy.md](deploy.md#出し直す前の版に戻す)）。覚えのないコードが出ていたのなら、覚えのある最新のタグにする。消した Worker を作り直すので、ふだんのトークンでは権限が足りない。[deploy.md の「Worker を作るとき」](deploy.md#worker-を作るとき)を先に読む。

## 荒らされている部屋がある

参加者を1人だけ外す操作と、参加を締め切る操作は、今は無い。部屋の URL を知っている人は誰でも入れるので、**URL を替える**のが、ただ1つの止め方になる。

1. 続けられるなら、そのまま最後まで進める。名前がふざけているだけなら、口頭で伝えるほうが早い。得点は部屋ごとなので、部屋を替えると引き継げない
2. 替えると決めたら、進行画面の「部屋を終える」で終える。終えた部屋は戻せない

   **こう出れば正しい**: 回答者の画面に、部屋が終わったことが出る。荒らしている人の接続も一緒に閉じる

3. 管理画面で、同じ問題セットから新しい部屋を作る。問題セットは部屋とは別に残っている

   **こう出れば正しい**: 新しい URL が、前の部屋と違う

4. 新しい URL を、参加する人だけが見る所で配る。前の URL を配った所が外から見えるなら、同じ所には書かない。QR コードを映す画面を、配信や写真に載せない

   **こう出れば正しい**: 待機画面の参加者が、知っている人だけになる。それを見てから始める

5. 終えた部屋に接続し続けられ、枠が減っているときは [event-abuse.md](event-abuse.md) へ進む

ホストの操作まで勝手に進むなら、荒らしではなく、ホストのアカウントか Cookie が奪われている。[ホストのアカウントが奪われた](#ホストのアカウントが奪われた)へ進む。

## secret が漏れた

コミットや Issue に貼ってしまったものは、消しても取り返せない。必ず取り替える。

1. 漏れたものの行を見て、「先に止める」を行う

   | 漏れたもの                                  | 先に止める                                                                                                                                                                                 | そのあと調べること                                                                                                                                                                                     |
   | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | Cloudflare の API トークン                  | Cloudflare の Manage account → Account API tokens で、**先に消す**。動いている本番は止まらない。デプロイだけができなくなる。[作り直す](deploy.md#トークンを作り直すやめる)のは、調べたあと | [覚えのないデプロイがないか](#覚えのないデプロイがないか)、[許可リストが変わっていないか](#許可リストが変わっていないか)。同じアカウントの、ほかのプロジェクトの D1 も読み書きできたので、そちらも見る |
   | `BETTER_AUTH_SECRET`                        | [すべてのホストのセッションを切る](#すべてのホストのセッションを切る)                                                                                                                      | [許可リストが変わっていないか](#許可リストが変わっていないか)。`host-data:check` が `0` でなければ、D1 に暗号化したトークンが残っているので、OAuth App の画面で Revoke all user tokens も押す（下）    |
   | `GITHUB_CLIENT_SECRET`                      | [作り直し](github-oauth-apps.md#client-secret-を作り直す)、新しい値を入れたら、ログインを確かめる前に古い値を Delete する                                                                  | 特になし。この値だけでは、ホストとしてログインできない                                                                                                                                                 |
   | リリースの App の秘密鍵                     | App の設定の `key_pairs` で、**先に消す**。新しい鍵は[入れ替えの手順](release.md#秘密鍵を入れ替える)で作る。次に版を出すときまでに入れればよい                                             | [覚えのないタグがないか](#覚えのないタグがないか)、覚えのないブランチと PR がないか                                                                                                                    |
   | ホストの Cookie（`ZUBAKUI_HOST_COOKIE` も） | [1人のホストのセッションだけを切る](#1人のホストのセッションだけを切る)                                                                                                                    | そのホストの問題セットが変わっていないか。管理者なら、[許可リストが変わっていないか](#許可リストが変わっていないか)                                                                                    |
   | D1 を書き出したファイル                     | 止められない。セッションは入っていないので、ログインはされない                                                                                                                             | 入っていたホストに、GitHub の ID と login と問題セット（正解を含む）が漏れたことを伝える。使う予定の問題は作り直す                                                                                     |
   | ローカルの `.dev.vars`                      | ローカル用の OAuth App の Client Secret を作り直す。本番とは別の値なので、本番には届かない                                                                                                 | 本番と同じ値を使っていなかったか。使っていれば、本番の行も行う                                                                                                                                         |

2. `BETTER_AUTH_SECRET` のときだけ、暗号化したトークンが残っていないかを見る

   ```sh
   pnpm --filter @zubatto-quiz/api run host-data:check --remote
   ```

   **こう出れば正しい**: `account_rows` が `0`（[host-data.md](host-data.md#前からある行をそろえる)）

3. 新しい値を入れたあとで、[deploy.md の「デプロイのあとに確かめる」](deploy.md#デプロイのあとに確かめる)の1と3を行う

   **こう出れば正しい**: 本番の URL が開き、GitHub でログインして `/admin` に入れる

4. どこから漏れたかを調べ、同じ所にあったほかの secret も取り替える
5. GitHub の secret scanning の警告が出ていたら、取り替えたあとで、リポジトリの Security の画面から Revoked として閉じる。開いたままだと、[次の確かめ](dashboard-settings.md#secret-scanning-と-push-protection)で `0` にならない

## ホストのアカウントが奪われた

1. [1人のホストを締め出す](#1人のホストを締め出す)。本人に確かめる前に行ってよい。問題セットは消えず、あとで戻せる
2. 本人に、GitHub とは別の連絡先で確かめる。メッセージを送った GitHub のアカウントは、奪った人が読んでいるかもしれない
3. 管理者のホストだったら、[許可リストが変わっていないか](#許可リストが変わっていないか)を見る
4. 本人に、GitHub のパスワードを替え、2要素認証を有効にし、ほかのセッションとトークンを消してもらう
5. 本人が取り戻したら、許可リストに足し直す（[1人のホストを締め出す](#1人のホストを締め出す)の終わり）。本人にログインしてもらい、問題セットが消えたり変わったりしていないかを見てもらう

   **こう出れば正しい**: 本人が `/admin` に入れ、問題セットが覚えのとおりに並ぶ

6. 問題セットが消されたり書き換えられたりしていて、7日以内なら、[D1 を戻す](backup-restore.md#time-travel-で戻す)ことができる。ほかのホストの変更も戻るので、作り直すほうが早いことも多い

本人が取り戻せないときは、締め出したままにする。データも消すと決めたら、[host-allowlist.md の「コマンドで外す」](host-allowlist.md#コマンドで外す)の手順2を行う。

## 開発者の GitHub のアカウントが奪われた

奪った人は、deploy.yaml を自分で動かし、自分で承認できる（[脅威モデル](../security/threat-model.md#本番の承認者が自分自身)）。**GitHub を取り戻す前に、Cloudflare の側から本番への道を切る。**

Cloudflare に GitHub のアカウントでログインしているなら、Cloudflare も奪われたものとして、[Cloudflare のアカウントが奪われた](#cloudflare-のアカウントが奪われた)を先に行う。

### 道を切る

1. Cloudflare の Manage account → Account API tokens で、デプロイのトークンを消す

   **こう出れば正しい**: 一覧から消える。これで、承認されても本番には何も出ない

2. 自分も管理者のホストなので、[自分を締め出す](#1人のホストを締め出す)。`wrangler` は Cloudflare のログインで動くので、GitHub が奪われていても使える
3. [覚えのないデプロイがないか](#覚えのないデプロイがないか)を、Cloudflare の側のコマンドで見る。あれば、すぐに[画面を止める](#画面を止める)

### GitHub を取り戻す

1. [GitHub のパスワードを替え](https://github.com/settings/security)、2要素認証を設定し直す。入れなければ、[GitHub のサポート](https://support.github.com/)に連絡する
2. 次を、使っているものも含めてすべて消し、あとで作り直す: [ほかのセッション](https://github.com/settings/sessions)、[Personal access token](https://github.com/settings/tokens)、[SSH の鍵](https://github.com/settings/keys)、[許可したアプリ](https://github.com/settings/applications)

   **こう出れば正しい**: 今使っているブラウザのセッションだけが残る。手元の `gh` は使えなくなるので、`gh auth login` し直す

3. [Security log](https://github.com/settings/security-log) で、覚えのない操作と、その始まりの時刻を見る

### 変えられたものを調べる

1. [dashboard-settings.md](dashboard-settings.md) の GitHub の節を、上からすべて行う。ルールセット・Environment・書き込める人・deploy key・webhook の変更は、ここで分かる
2. [覚えのないタグがないか](#覚えのないタグがないか)を見る
3. main に、覚えのないコミットがないかを見る

   ```sh
   git fetch origin
   git log --format='%h %ad %an %s' --date=iso -20 origin/main
   ```

   **こう出れば正しい**: どれも、自分がマージした覚えのある PR で、末尾に PR の番号（`(#464)` など）が付く。作者は、自分のほかに `dependabot[bot]`・`renovate[bot]` とリリースの App のことがある

4. [許可リストが変わっていないか](#許可リストが変わっていないか)を見る

### 取り替えて、戻す

本番に覚えのないコードが出ていたら、**先に正しいコードを出してから**、シークレットを取り替える。逆にすると、新しいシークレットも、そのコードに読まれる。

1. Cloudflare の API トークンを[作り直す](deploy.md#トークンを作り直すやめる)
2. 覚えのないコードが出ていたら、覚えのある最新の `v*` タグを[出し直す](deploy.md#出し直す前の版に戻す)

   **こう出れば正しい**: [deploy.md の「デプロイのあとに確かめる」](deploy.md#デプロイのあとに確かめる)の 0 で、2つの Worker のコミットが、どちらもそのタグになる

3. [secret-rotation.md の「年に1回の取り替え」](secret-rotation.md#年に1回の取り替え)の2〜5を行う。OAuth App も GitHub のアカウントの中にあるので、`GITHUB_CLIENT_SECRET` も必ず取り替える。どの古い値も、待たずにすぐ消す
4. 自分を管理者として許可リストに[足し直す](host-allowlist.md#最初の管理者を入れる)

   **こう出れば正しい**: GitHub でログインし、`/admin/hosts` が開く

## Cloudflare のアカウントが奪われた

Worker のコード、シークレット、D1 のすべてに届く。順番は、Cloudflare の文書（Secure a compromised account など）に合わせた。

1. パスワードを替え、2要素認証を設定し直す（My Profile → Authentication）。入れなければ、Cloudflare のサポートに連絡する
2. My Profile → Sessions で、ほかのセッションをすべて Revoke する
3. My Profile → API Tokens と、Manage account → Account API tokens のトークンをすべて消す。My Profile → Access Management → Connected Applications で、Wrangler も含めてすべて Revoke する

   **こう出れば正しい**: 手元の `pnpm exec wrangler whoami` が、ログインしていないと答える。`pnpm exec wrangler login` し直す

4. Manage account → Members に、覚えのない人がいないかを見る。Audit logs で、覚えのない操作と、その始まりの時刻を見る
5. [覚えのないデプロイがないか](#覚えのないデプロイがないか)、[許可リストが変わっていないか](#許可リストが変わっていないか)、[dashboard-settings.md](dashboard-settings.md#cloudflare-コマンドで確かめるもの) の Cloudflare の2つの節を見る。D1 が壊されていれば、7日以内なら[戻せる](backup-restore.md#time-travel-で戻す)
6. 上の[取り替えて、戻す](#取り替えて戻す)の1〜3を行う。シークレットは読まれたものとして、すべて取り替える
7. 同じアカウントにある、ほかのプロジェクトも同じように調べる

## 調べるためのコマンド

### 覚えのないデプロイがないか

Cloudflare の側の記録を見る。GitHub が奪われていても読める。

```sh
for name in zubakui-api zubakui-web; do
  echo "$name"
  pnpm exec wrangler deployments list --name "$name" --json | jq -r 'sort_by(.created_on) | .[] | "\(.created_on) \(.source)"'
done
```

続けて、GitHub の側で deploy.yaml を動かした記録を見る。

```sh
gh api 'repos/XeicuLy/zubatto-quiz/actions/workflows/deploy.yaml/runs?per_page=15' \
  --jq '.workflow_runs[] | "\(.created_at) \(.actor.login) \(.head_branch) \(.head_sha[0:7]) \(.conclusion)"'
```

**こう出れば正しい**: どちらも、自分が動かした覚えのある時刻だけが並ぶ。Cloudflare の側の1件ごとに、その数分前に始まった、成功した run が GitHub の側にある。時刻はどれも UTC（日本時間より9時間前）。承認まで待たせたときは、その分だけ離れる。シークレットを入れ替えたときも、Cloudflare の側に1件増えることがある。動かした人は自分だけ（v1.3.0 までの run は、リリースの App のこともある）。

Cloudflare の側に、対になる run がないデプロイがあれば、トークンか Cloudflare のアカウントを使って、deploy.yaml の外から出されている。

### 許可リストが変わっていないか

```sh
pnpm exec wrangler d1 execute DB --remote \
  --command "SELECT github_user_id, note, is_admin, datetime(created_at / 1000, 'unixepoch') AS created_at_utc FROM host_allowlist ORDER BY created_at"
```

**こう出れば正しい**: 知っている人だけが並び、`is_admin` が `1` なのは管理者だけ。覚えのない行があれば[締め出す](#1人のホストを締め出す)。その人が作ったものも要らないので、[host-allowlist.md の「コマンドで外す」](host-allowlist.md#コマンドで外す)で user ごと消す。いるはずの人がいなければ、外されている。問題セットも消えているので、7日以内なら [D1 を戻す](backup-restore.md#time-travel-で戻す)かを考える。

### 覚えのないタグがないか

```sh
diff <(git ls-remote --tags origin 'v*' | grep -v '\^{}' | sed 's#.*refs/tags/##' | sort) <(gh release list --limit 200 --json tagName --jq '.[].tagName' | sort) && echo 'タグと Release が同じ'
gh release list --limit 5
```

**こう出れば正しい**: `タグと Release が同じ` と出て、Release の一覧は、自分が出した覚えのあるものだけ。差が出たら、`<` の行が Release のないタグ。消し方は [branch-protection.md の「打ち間違えたタグを消す」](branch-protection.md#打ち間違えたタグを消す)。

## 片づいたあとに

1. 何が起きたか、いつ気付いたか、何をしたかを書き留める。公開の Issue に書くときは、secret の値・名前・GitHub の ID・IP を入れない
2. ほかの人のデータ（ホストの GitHub の ID や問題セット）が見られたなら、その人に伝える
3. この手順書のとおりに進まなかった所を直す
4. [脅威モデル](../security/threat-model.md)に、新しく分かった経路や、受け入れたリスクの「見直す合図」に当たるものがないかを見る
