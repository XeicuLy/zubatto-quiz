# D1 の退避と復元

本番の D1（`zubakui`）には、許可リスト・ホスト・問題セット・部屋の一覧がある。消したり壊したりしたときに戻す方法と、そのために前もってしておくことを書く。

戻し方は2つある。ふだんは Time Travel で足りる。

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
- 消したセッションが戻り、新しくログインした人のセッションは消える。[incident.md](incident.md) の手順でセッションを消したあとなら、消し直す
- その間に作った部屋が、管理画面の一覧から消える。部屋そのものは DO に残るので、URL を知っていれば使える

1. 許可リストを控える。[host-allowlist.md の「誤って外したとき」](host-allowlist.md#誤って外したとき)の手順1と2を行う
2. マイグレーションの前に戻すときは、先に、そのマイグレーションが入っていない前のタグの API を出す（[deploy.md の「出し直す・前の版に戻す」](deploy.md#出し直す前の版に戻す)）。マイグレーションは古いコードでも動くもの（表や列を足すもの）だけなので、この順なら、どの時点でもコードと表が合う。逆の順だと、新しいコードが、まだない列を読んで失敗する
3. 戻す

   ```sh
   pnpm exec wrangler d1 time-travel restore DB --bookmark=<控えた bookmark>
   ```

   **こう出れば正しい**: 「This will overwrite all data in database」と聞かれるので `y` と答えると、`restored back to bookmark …` と出る。続けて出る `To undo this operation, you can restore to the previous bookmark: …` の bookmark を控える。戻したことを取り消すときに使う

4. 中身を確かめる

   ```sh
   pnpm exec wrangler d1 execute DB --remote \
     --command "SELECT (SELECT count(*) FROM host_allowlist) AS hosts, (SELECT count(*) FROM user) AS users, (SELECT count(*) FROM question_sets) AS question_sets, (SELECT count(*) FROM questions) AS questions"
   pnpm exec wrangler d1 migrations list DB --remote --env=""
   ```

   **こう出れば正しい**: 1つ目は、戻した時点の数になっている（消えた問題セットの分が増えているなど）。2つ目は、手順2を行ったときは、取り消したマイグレーションが「まだ当てていない」として並ぶ。行っていないときは `No migrations to apply!` と出る

5. 控えた許可リストと比べて直す。[host-allowlist.md の「誤って外したとき」](host-allowlist.md#誤って外したとき)の手順4と5を行う。ホストを誤って外したのでなければ、戻ってきた人は全員、もう一度外す

違う時点に戻してしまったら、手順3で控えた取り消し用の bookmark で、もう一度手順3を行う。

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

   **こう出れば正しい**: 1つ目と2つ目は、[上の「Time Travel で戻す」](#time-travel-で戻す)の手順4の1つ目のコマンドで出る `question_sets` と `questions` と同じ数。3つ目は `0`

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
2. 最新のタグを出し直す（[deploy.md の「出し直す・前の版に戻す」](deploy.md#出し直す前の版に戻す)）。マイグレーションで表ができ、API の Worker が新しい D1 につながる。許可リストが空なので、手順3が終わるまでは誰もログインできない
3. ファイルを入れる

   ```sh
   pnpm exec wrangler d1 execute DB --remote --file ~/zubakui-backup/d1.sql
   ```

   **こう出れば正しい**: 聞かれたら `y` と答えると、エラーなしで終わる。途中で失敗したときは何も入らず、元の状態に戻るので、直してから流し直してよい

4. [上の「Time Travel で戻す」](#time-travel-で戻す)の手順4の1つ目のコマンドで数を見る

   **こう出れば正しい**: 書き出す前の数と同じ

5. 本番の URL の `/login` からログインし、問題セットが見えることを確かめる。セッションは書き出していないので、全員がログインし直す

書き出しから取り込みまでの往復は、手元の D1 で 2026-12-20 に確かめた（6つの表の行の数が同じで、外部キーの食い違いが0件、`session` は0行。wrangler 4.173.1）。本番の D1 では試していない。
