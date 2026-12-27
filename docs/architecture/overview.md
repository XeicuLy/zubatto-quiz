# ズバクイの全体像

初めて読む人のための1ページ目。細かい約束は書かず、何がどこで動いているかの雰囲気だけを伝える。

## ズバクイとは

ズバッとクイズ（ズバクイ）は、会場のみんなで同時に遊ぶリアルタイムのクイズ。正解したかどうかに加えて、答えた速さも点になる。

- **ホスト**は、GitHub でログインして問題を作り、部屋を開いて進行する。画面は会場のスクリーンに映せる
- **回答者**は、ホストが配った URL か QR コードをスマホで開き、名前を入れるだけで参加する。ログインは要らない

## 全体の構成

全部が Cloudflare の上で、TypeScript だけで動いている。

```mermaid
flowchart LR
  B["ブラウザ<br/>ホスト・回答者"] --> W["画面の Worker"]
  W -->|"/api/ で始まる要求"| A["API の Worker"]
  A -->|"ログイン・問題セット"| D[("D1")]
  A -->|"WebSocket"| R["部屋の DO<br/>部屋ごとに1つ"]
```

- **画面の Worker** は、画面のファイルを配り、`/api/` で始まる要求だけを API の Worker へ渡す。ブラウザからは1つのサイトに見える
- **API の Worker** は、ログインや問題セットの保存を受け持ち、部屋への接続を、その部屋の DO へつなぐ
- **D1** は Cloudflare のデータベース。ホストと、ホストが作った問題セットを、部屋が終わっても残す
- **部屋の DO**（Durable Object）は、部屋ごとに1つだけ動く小さなサーバー。参加者、回答、得点をすべて持ち、部屋の今の状態はここだけで決まる

部屋を作るときに、問題セットを D1 から部屋の DO へ写す。遊んでいる間は、部屋の DO だけで進む。

## 1問の流れ

ホストがボタンを押すたびに、部屋の DO が段階を1つ進め、つながっている全員へ WebSocket で知らせる。画面は、届いたものを描くだけにしている。

```mermaid
stateDiagram-v2
  state "出題" as question
  state "受付中" as accepting
  state "① 正解と回答の分布" as revealed
  state "② 最速正解の発表" as fastest
  state "③ 途中経過" as standings
  state "最終ランキング" as final
  [*] --> question: 問題を出す
  question --> accepting: 受付を始める
  accepting --> revealed: 締切
  revealed --> fastest: 最速正解を発表する
  fastest --> standings: 出したいときだけ
  fastest --> question: 次の問題へ
  standings --> question: 次の問題へ
  fastest --> final: 最後の問題のあと
  final --> [*]
```

- 出題と受付を分けているのは、読み上げのあいだに回答時間が減らないようにするため
- 回答した速さは回答者の端末で計る。通信の遅い人が損をしないようにするため。あり得ない速さは、部屋の DO が直す
- 正解は、締切まで部屋の DO の外に出さない。端末に届いていると、のぞき見できてしまうため
- 通信が切れても、同じ端末で開き直せば、同じ名前と得点で続きから戻れる

## どのフォルダーに何があるか

| フォルダー          | 中身                                                      |
| ------------------- | --------------------------------------------------------- |
| `apps/web`          | 画面（React）と、画面の Worker                            |
| `apps/api`          | API の Worker と、部屋の DO                               |
| `packages/protocol` | 画面と API のあいだで送り合うデータの形                   |
| `packages/scoring`  | 得点と順位の計算                                          |
| `e2e`               | ブラウザを動かして、始めから終わりまで遊ぶテスト          |
| `tools`             | リリース、負荷テスト、設定の確認などの道具                |
| `docs`              | 文書。設計の判断の記録（ADR）と、運用の手順書もここにある |

## 次に読むもの

- 画面を直したい: [frontend.md](frontend.md) と、コードの地図の [apps/web/src/README.md](../../apps/web/src/README.md)
- API や部屋を直したい: [backend.md](backend.md)
- テストを書きたい: [testing.md](testing.md)
- デプロイやリリースを知りたい: [operations.md](operations.md)
- ほかの文書を探したい、ID や用語の意味を知りたい: [docs/README.md](../README.md)
