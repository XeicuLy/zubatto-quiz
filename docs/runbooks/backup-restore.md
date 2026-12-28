# D1 の退避と復元

本番の D1（`zubakui`）には、許可リスト・ホスト・問題セット・部屋の一覧がある。データを消したり壊したりしたとき、マイグレーションのあるバージョンを出す前、D1 を消す前に使う。

戻し方は2つある。ふだんは Time Travel で足りる。

```mermaid
flowchart TB
  Q{"D1 そのものを<br/>消すか、作り直すか"}
  Q -->|いいえ| T["Time Travel で戻す"]
  Q -->|はい| E["先にファイルへ書き出し、<br/>作り直してから取り込む"]
```

|                | Time Travel                                    | ファイルへの書き出し（`d1 export`）                          |
| -------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| 使うとき       | データを壊した、マイグレーションの前に戻したい | D1 そのものを消す・作り直す前                                |
| 戻せる範囲     | 7日前までのどの時点にも戻せる（Workers Free）  | 書き出した時点だけ                                           |
| 用意するもの   | 何も要らない。いつも記録されている             | その都度、コマンドで書き出す                                 |
| 戻せないもの   | D1 を消したあと（戻せないものとして扱う）      | ログインのセッション（わざと書き出さない）                   |
| 残しておく期間 | 7日で自動で消える                              | 7日で手で消す（[下の「7日たったら消す」](#7日たったら消す)） |

- 7日と、戻せる回数の上限（1つの D1 につき10分に10回）は、Cloudflare の D1 の上限のページで 2026-12-20 に確かめた
- 部屋の進行・回答・得点は D1 ではなく部屋の DO にある。この手順では戻せない
- **本番の最中は、戻すことも書き出すこともしない。** 戻すと動いている問い合わせが取り消され、書き出している間はほかの問い合わせが待たされる

## コマンドの場所

`wrangler` のコマンドは `apps/api` で実行する。`DB` は `wrangler.jsonc` の D1 の binding の名前。先に `pnpm exec wrangler login` でログインしておく。

```sh
cd apps/api
```

## 前もって位置を控える

Time Travel は、D1 の時点を bookmark という文字列で指す。次の作業の**前**に、今の bookmark を控える。

- マイグレーションのあるコミットを本番に出すとき。`verify-ci` が終わって承認を待っている間（[deploy.md の「版を出す」](deploy.md#版を出すふだん)の 4 で承認を押す前）に控える
- 本番の D1 を `wrangler d1 execute` で書き換えるとき
- ホストを外すとき（問題セットも消えるため。[host-allowlist.md](host-allowlist.md#外すホストの取り消し)）

1. マイグレーションがあるかを見る。リポジトリのどこで実行してもよい

   ```sh
   git fetch --tags origin
   git diff --name-only <最新の v* タグ> <出すコミット> -- ':/apps/api/migrations/*.sql'
   ```

   **こう出れば正しい**: マイグレーションがなければ何も出ない。あれば `apps/api/migrations/0003_….sql` のように、足したファイルだけが出る。前からあるファイルが出たら、当て済みのマイグレーションを書き換えているので、出さずに直す

2. 今の bookmark を控える

   ```sh
   pnpm exec wrangler d1 time-travel info DB
   ```

   **こう出れば正しい**: `The current bookmark is '000000a2-…'` と出る。この文字列と、今の時刻を控える

控え忘れても、7日以内なら時刻から引ける。時刻は UTC（末尾が `Z`）か、`+09:00` を付けて書く。

```sh
pnpm exec wrangler d1 time-travel info DB --timestamp=2026-12-20T09:00:00+09:00
```

**こう出れば正しい**: `Timestamp '…' corresponds with bookmark '…'` と出る。出てきた時刻が、思っていた時刻と同じかを見る。

## Time Travel で戻す

D1 **全体**がその時点に戻る。1人のホストや1つの表だけを戻すことはできない。戻すと、その時点より後の次のものも一緒に変わる。

- ほかのホストの問題セットの変更が消える
- 許可リストの足し外しと、管理者の印の付け外しが戻る。**その間に外したホストが、また入れるようになる**
- 消したセッションが戻る。外したホストの許可リストの行と一緒に戻ると、**前の Cookie のままで、また入れる**。そのため、戻したらセッションをすべて消す（下の手順5）。全員がログインし直しになる
- その間に作った部屋が、管理画面の一覧から消える。部屋そのものは DO に残るので、URL を知っていれば使える

1. 許可リストを控える。[host-allowlist.md の「誤って外したとき」](host-allowlist.md#誤って外したとき)の手順1と2を行う
2. マイグレーションの前に戻すときは、先に、そのマイグレーションが入っていない前のタグの API を出す（[deploy.md の「出し直す・前の版に戻す」](deploy.md#出し直す前の版に戻す)）。マイグレーションは古いコードでも動くもの（表や列を足すもの）だけなので、この順なら、どの時点でもコードと表が合う。逆の順だと、新しいコードが、まだない列を読んで失敗する
3. 戻す時点より後にホストを外したり締め出したりしたときと、していないと言い切れないときは、[画面を止める](incident.md#画面を止める)。止めずに戻すと、手順5と6が終わるまで、その人が入れる。手順2のデプロイは画面の Worker を作り直すので、終わってから止める
4. 戻す

   ```sh
   pnpm exec wrangler d1 time-travel restore DB --bookmark=<控えた bookmark>
   ```

   **こう出れば正しい**: 「This will overwrite all data in database」と聞かれるので `y` と答えると、`restored back to bookmark …` と出る。続けて出る `To undo this operation, you can restore to the previous bookmark: …` の bookmark を控える。戻したことを取り消すときに使う

5. すぐに、セッションをすべて消す

   ```sh
   pnpm exec wrangler d1 execute DB --remote --command "DELETE FROM session"
   pnpm exec wrangler d1 execute DB --remote --command "SELECT count(*) AS sessions FROM session"
   ```

   **こう出れば正しい**: 2つ目の `sessions` が `0`。画面を止めていなければ、そのあとにログインした人の分だけ増えていることがある

6. 続けて、控えた許可リストと比べて直す。[host-allowlist.md の「誤って外したとき」](host-allowlist.md#誤って外したとき)の手順4と5を行う。戻ってきた人は、外した人なら外し直し、締め出しただけの人なら許可リストの行だけを消し直す（問題セットは残す）。止めた画面は、手順8まで戻さない
7. 中身を確かめる

   ```sh
   pnpm exec wrangler d1 execute DB --remote \
     --command "SELECT (SELECT count(*) FROM host_allowlist) AS hosts, (SELECT count(*) FROM user) AS users, (SELECT count(*) FROM question_sets) AS question_sets, (SELECT count(*) FROM questions) AS questions"
   pnpm exec wrangler d1 migrations list DB --remote --env=""
   ```

   **こう出れば正しい**: 1つ目は、戻した時点の数になっている（消えた問題セットの分が増えているなど）。手順6で外し直した人がいれば、その人の分は減る（締め出しただけの人は `hosts` だけが減る）。2つ目は、手順2を行ったときは、取り消したマイグレーションが「まだ当てていない」として並ぶ。行っていないときは `No migrations to apply!` と出る

8. 手順3で画面を止めたときは、[incident.md の「画面を止める」](incident.md#画面を止める)の終わりのとおりに戻す。手順2で前のタグを出したときは、そのタグを出し直す

違う時点に戻してしまったら、**手順1からやり直す**。手順4では、正しい時点の bookmark を渡す。戻したこと自体を取り消すときは、手順4で控えた取り消し用の bookmark を渡す。やり直しでも、戻すたびに、その間に外した人と消したセッションが戻るので、許可リストを控え直し、画面を止めるかを決め直す。

## ファイルに書き出す

D1 を消す前（[stop-and-usage.md の「D1 も消すとき」](stop-and-usage.md#d1-も消すとき)）や、別の地域に作り直す前に行う。定期的には書き出さない。外したホストのデータが手元に残り続けると、「7日で消える」という約束（[ADR 0016](../adr/0016-do-not-keep-host-personal-data.md)）と合わなくなるため。

1. 書き出す表を確かめる

   ```sh
   pnpm exec wrangler d1 execute DB --remote \
     --command "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
   ```

   **こう出れば正しい**: 手順2の `--table` に並べた6つと、書き出さない表（`session`・`verification`・`d1_migrations` と、`sqlite_` か `_cf_` で始まるもの）だけが出る。ほかの表があれば、スキーマに足したのにこの手順書へ足し忘れている。手順2の `--table` に足し、この手順書も直す

2. リポジトリの外に書き出す。`~/zubakui-backup` は、クラウドに同期するフォルダの中に置かない

   ```sh
   mkdir -p -m 700 ~/zubakui-backup
   pnpm exec wrangler d1 export DB --remote --no-schema \
     --table host_allowlist --table user --table account \
     --table question_sets --table questions --table rooms \
     --output ~/zubakui-backup/d1.sql
   ```

   **こう出れば正しい**: 「your D1 database will be unavailable to serve queries」と聞かれるので `y` と答えると、最後までエラーなしで終わる。途中に出る URL は、1時間のあいだ誰でも同じ中身を取れるので、出力をどこにも貼らない

   - `session` を入れないのは、ログインのセッションの値がそのまま書き出されるため。戻したあとにログインし直せば足りる
   - 表の形（`CREATE TABLE`）も入れない（`--no-schema`）。戻すときはマイグレーションで作る

3. 中身を確かめる

   ```sh
   grep -c '^INSERT INTO "question_sets"' ~/zubakui-backup/d1.sql
   grep -c '^INSERT INTO "questions"' ~/zubakui-backup/d1.sql
   grep -c '^INSERT INTO "session"' ~/zubakui-backup/d1.sql
   ```

   **こう出れば正しい**: 1つ目と2つ目は、[上の「Time Travel で戻す」](#time-travel-で戻す)の手順7の1つ目のコマンドで出る `question_sets` と `questions` と同じ数。3つ目は `0`

書き出してから元の D1 を消すまでは、ホストの足し外しをしない。したときは、書き出し直す。ファイルから戻すと許可リストも書き出した時点に戻り、そのあとに外した人がまた入れるようになるため。

ファイルには、ホストの GitHub の ID と login、問題セット（正解を含む）が入る。人に渡したり、どこかに貼ったりしない。

### 7日たったら消す

用が済んだら、遅くとも書き出してから7日で消す。

```sh
rm ~/zubakui-backup/d1.sql
ls ~/zubakui-backup
```

**こう出れば正しい**: `ls` が何も出さない。

## 書き出したファイルから戻す

新しく作った、空の D1 に入れる。行のある D1 には入れない。

1. D1 を作る（[README の「本番の環境を一から作る」](../../README.md#本番の環境を一から作る)の手順2）。名前は同じ `zubakui` にする
2. 最新のタグを出し直す（[deploy.md の「出し直す・前の版に戻す」](deploy.md#出し直す前の版に戻す)）。マイグレーションで表ができ、API の Worker が新しい D1 につながる。許可リストが空なので、手順4が終わるまでは誰もログインできない
3. 書き出したあとにホストを外したり締め出したりしたときと、していないと言い切れないときは、ここで[画面を止める](incident.md#画面を止める)。取り込むと、書き出した時点の許可リストが入り、手順5で直すまで、その人が入れるため。手順2より前に止めても意味がない（手順2のデプロイが画面の Worker を作り直し、そのあとも許可リストは空のまま）
4. ファイルを入れる

   ```sh
   pnpm exec wrangler d1 execute DB --remote --file ~/zubakui-backup/d1.sql
   ```

   **こう出れば正しい**: 聞かれたら `y` と答えると、エラーなしで終わる

   エラーで終わったときは、**すぐに流し直さず、先に数を見る**（[上の「Time Travel で戻す」](#time-travel-で戻す)の手順7の1つ目のコマンド）。取り込みは Cloudflare の側で進み、wrangler は終わったかを問い合わせているだけなので、通信が切れてコマンドが失敗しても、取り込みは終わっていることがある

   - 書き出す前の数と同じ: 入っている。手順5へ進む
   - どれも `0`: 入っていないか、まだ途中。数分待ってもう一度見て、`0` のままなら、エラーの原因を直してから流し直す。取り込みそのものが失敗したときは、D1 は元の状態に戻る
   - 数を見るコマンドも失敗する: 取り込みの間は D1 が問い合わせに答えない。数分待って、もう一度見る

5. すぐに許可リストを見て、書き出したあとに外した人がいれば、もう一度外す（[host-allowlist.md の「コマンドで外す」](host-allowlist.md#コマンドで外す)）。締め出しただけの人は、許可リストの行だけを消す（[incident.md の「1人のホストを締め出す」](incident.md#1人のホストを締め出す)の手順2）。問題セットは残す

   ```sh
   pnpm exec wrangler d1 execute DB --remote \
     --command "SELECT github_user_id, note, is_admin FROM host_allowlist ORDER BY github_user_id"
   ```

   **こう出れば正しい**: 今入ってよい人だけが並び、`is_admin` が `1` なのは今の管理者だけ

6. [上の「Time Travel で戻す」](#time-travel-で戻す)の手順7の1つ目のコマンドで数を見る

   **こう出れば正しい**: 書き出す前の数と同じ（手順5で外した人がいれば、その分だけ少ない。締め出しただけの人は `hosts` だけが減る）

7. 手順3で画面を止めたときは、[incident.md の「画面を止める」](incident.md#画面を止める)の終わりのとおりに戻す
8. 本番の URL の `/login` からログインし、問題セットが見えることを確かめる。セッションは書き出していないので、全員がログインし直す

書き出しから取り込みまでの往復は、手元の D1 で 2026-12-20 に確かめた（6つの表の行の数が同じで、外部キーの食い違いが0件、`session` は0行。wrangler 4.173.1）。本番の D1 では試していない。
