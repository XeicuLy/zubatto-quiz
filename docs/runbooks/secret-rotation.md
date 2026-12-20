# secret の取り替え

本番の secret を、漏れていなくても年に1回取り替える。気付かないうちに漏れていても、使える期間を1年までにするため。

**漏れた疑いがあるときは、この手順書ではなく [incident.md の「secret が漏れた」](incident.md#secret-が漏れた)を読む。** 順番が違う。ふだんは新しい値を入れてから古い値を消すが、漏れたときは古い値を先に使えなくする。

## 一覧

作り方と入れ方の本体は、右端の手順書にある。

| secret                                       | 置き場所                           | 漏れるとできること                                                                            | 間隔                   | 手順                                                                  |
| -------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------- |
| Cloudflare の API トークン                   | GitHub の Environment `production` | 2つの Worker を書き換える。アカウントの**すべての D1** を読み書きする（ズバクイ以外のものも） | 1年（期限も1年にする） | [deploy.md](deploy.md#トークンを作り直すやめる)                       |
| リリースの App の秘密鍵                      | GitHub の Environment `release`    | リポジトリのブランチと `v*` のタグを書く。本番に出すには、別に承認が要る                      | 1年                    | [release.md](release.md#秘密鍵を入れ替える)                           |
| `GITHUB_CLIENT_SECRET`（本番用の OAuth App） | API の Worker のシークレット       | ズバクイの OAuth App のふりをして、GitHub とやりとりする                                      | 1年                    | [github-oauth-apps.md](github-oauth-apps.md#client-secret-を作り直す) |
| `BETTER_AUTH_SECRET`                         | API の Worker のシークレット       | D1 のセッションの値も一緒に漏れると、ホストのログイン Cookie を作れる                         | 1年                    | [secrets.md](secrets.md#値を変える)                                   |

- `BETTER_AUTH_URL` と `GITHUB_CLIENT_ID`、`RELEASE_APP_CLIENT_ID`、`CLOUDFLARE_ACCOUNT_ID` は秘密の値ではないので、取り替えない
- ローカルの `.dev.vars` の値は、本番とは別の値で、自分の手元でしか使えないので、定期的には取り替えない

## 前に取り替えた日を見る

**4つとも終わった日は、自分のカレンダーで見る**（下の手順7で書く）。API の Worker のシークレットの日付は、次のコマンドには出ない。GitHub の日付だけが新しいときは、途中で止まって、Worker の2つが古いままかもしれない。

GitHub に置いた2つの日付は、コマンドでも見られる。

```sh
gh secret list --env production
gh secret list --env release
```

**こう出れば正しい**: `CLOUDFLARE_API_TOKEN` と `RELEASE_APP_PRIVATE_KEY` の日付が、どちらもカレンダーに書いた日と同じころで、1年以内。カレンダーに終わった日が書かれていなければ、4つとも取り替え直す。

## 年に1回の取り替え

本番のない日に、次の順で行う。4つとも、途中で止めても本番は動き続ける。最後の `BETTER_AUTH_SECRET` だけは、全員がログインし直しになる。

1. **Cloudflare の API トークン**。[deploy.md の「トークンを作り直す・やめる」](deploy.md#トークンを作り直すやめる)のとおりに作り直す

   **こう出れば正しい**: 新しいトークンを入れたあと、本番に出ているタグの上で動かした run の `deploy` が成功する。それを見てから、古いトークンを消す

2. **リリースの App の秘密鍵**。[release.md の「秘密鍵を入れ替える」](release.md#秘密鍵を入れ替える)のとおりに入れ替える

   **こう出れば正しい**: `gh secret list --env release` の日付が今日になる。実際に使えるかは、次に版を出したときに、`release` の `Create GitHub App token` の step が通ることで分かる。落ちたら、鍵を作り直して入れ、その run の `release` を Re-run する

3. **`GITHUB_CLIENT_SECRET`**。[github-oauth-apps.md の「Client Secret を作り直す」](github-oauth-apps.md#client-secret-を作り直す)の手順1を、本番用の OAuth App で行う。古い値は、手順5まで消さない
4. **`BETTER_AUTH_SECRET`**。[incident.md の「すべてのホストのセッションを切る」](incident.md#すべてのホストのセッションを切る)のとおりに入れ直す
5. 3と4を、1回のログインでまとめて確かめる

   **こう出れば正しい**: ログインしていたブラウザで `/admin` を開き直すと、`/login` に戻される（4が効いている）。そこから GitHub でログインでき、`/admin` に入れる（3が効いている）。確かめたら、OAuth App の画面で古い Client Secret を Delete する

6. 同じ日に、[dashboard-settings.md](dashboard-settings.md) で画面の設定を確かめる
7. 1〜5が4つとも終わったら、終わった日と次の期限（1年後の1か月前）を、自分のカレンダーに入れる。途中で止めたときは、終わった日は書かず、残っている secret の名前と続きをする日を入れる。Cloudflare のトークンは期限が切れると、次のデプロイが認証のエラーで止まる。動いている本番は止まらない
