# Changelog

## v1.10.0

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.9.0...v1.10.0)

### 🚀 Enhancements

- ホストごとの問題セットの数に上限を設ける ([#447](https://github.com/XeicuLy/zubatto-quiz/pull/447))
- API の入口で要求の数を絞る ([#452](https://github.com/XeicuLy/zubatto-quiz/pull/452))
- 外したホストの進行中の WebSocket を切る ([#474](https://github.com/XeicuLy/zubatto-quiz/pull/474))
- 部屋に寿命を設け、終わった部屋のデータを片づける ([#476](https://github.com/XeicuLy/zubatto-quiz/pull/476))
- ホストごとの部屋数に上限を設ける ([#477](https://github.com/XeicuLy/zubatto-quiz/pull/477))

### 🔥 Performance

- React Compiler を公式の Rust 版に替えてビルドを速くする ([#467](https://github.com/XeicuLy/zubatto-quiz/pull/467))

### 📖 Documentation

- Vite+ を採らないことを ADR 0019 に残す ([#451](https://github.com/XeicuLy/zubatto-quiz/pull/451))
- バックアップ・インシデント・secret の取り替え・設定の確かめの手順書を足す ([#465](https://github.com/XeicuLy/zubatto-quiz/pull/465))
- Renovate を使う方針と main の守り方を ADR 0020 に残す ([#506](https://github.com/XeicuLy/zubatto-quiz/pull/506))

## v1.9.0

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.8.0...v1.9.0)

### 🚀 Enhancements

- 不正なメッセージを送り続ける接続を切る ([#424](https://github.com/XeicuLy/zubatto-quiz/pull/424))
- 部屋が終わったら回答者の秘密を消す ([#430](https://github.com/XeicuLy/zubatto-quiz/pull/430))
- 問題セットに選択肢ごとのコメントを書けるようにする ([#440](https://github.com/XeicuLy/zubatto-quiz/pull/440))
- 途中経過の各行に順位の変化を載せる ([#441](https://github.com/XeicuLy/zubatto-quiz/pull/441))
- 途中経過の表に順位の変化を出す ([#442](https://github.com/XeicuLy/zubatto-quiz/pull/442))
- 正解発表で投影に選択肢のコメントを送る ([#443](https://github.com/XeicuLy/zubatto-quiz/pull/443))
- 問題の編集画面で選択肢にコメントを書けるようにする ([#444](https://github.com/XeicuLy/zubatto-quiz/pull/444))
- 投影の正解発表に選択肢のコメントを出す ([#445](https://github.com/XeicuLy/zubatto-quiz/pull/445))

### 🩹 Fixes

- 見えない名前と、重ねた結合文字を断る ([#422](https://github.com/XeicuLy/zubatto-quiz/pull/422))
- Better Auth の設定を明示し、ログインの開始で D1 に書かない ([#423](https://github.com/XeicuLy/zubatto-quiz/pull/423))

## v1.8.0

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.7.1...v1.8.0)

### 🚀 Enhancements

- 進行中の部屋を見失わないようにする ([#408](https://github.com/XeicuLy/zubatto-quiz/pull/408))
- ホストの管理で、自分の行に「あなた」の印を付ける ([#418](https://github.com/XeicuLy/zubatto-quiz/pull/418))

### 🩹 Fixes

- API の入口で、よそのオリジンの書き込みと大きすぎる本文を断る ([#410](https://github.com/XeicuLy/zubatto-quiz/pull/410))

## v1.7.1

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.7.0...v1.7.1)

### 🩹 Fixes

- 処理中のボタンからフォーカスが外れないようにする ([#405](https://github.com/XeicuLy/zubatto-quiz/pull/405))
- オフラインで押した操作が、黙って止まらないようにする ([#406](https://github.com/XeicuLy/zubatto-quiz/pull/406))
- 操作や画面の移動のあとにフォーカスと読み上げを残さないようにする ([#407](https://github.com/XeicuLy/zubatto-quiz/pull/407))

## v1.7.0

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.6.0...v1.7.0)

### 🚀 Enhancements

- 待機の画面を1画面に収め、QR コードと途中経過を投影で読める大きさにする ([#386](https://github.com/XeicuLy/zubatto-quiz/pull/386))
- ログインでホストの email・アバター・トークン・IP・User-Agent を保存しない ([#389](https://github.com/XeicuLy/zubatto-quiz/pull/389))
- ホストを外したら user の行ごと消し、問題セットも消す ([#390](https://github.com/XeicuLy/zubatto-quiz/pull/390))
- 回答時間に、受付を始めた時刻から計算した下限を設ける ([#391](https://github.com/XeicuLy/zubatto-quiz/pull/391))
- 前からあるホストの行を、ログインと同じ保存の規則で書き換えるコマンドを足す ([#397](https://github.com/XeicuLy/zubatto-quiz/pull/397))

### 🩹 Fixes

- 終わった部屋の回答者の画面の文を、できることに合わせる ([#387](https://github.com/XeicuLy/zubatto-quiz/pull/387))
- 問題セットの編集画面を開き直すと、保存する前の内容が出るのを直す ([#403](https://github.com/XeicuLy/zubatto-quiz/pull/403))

### 📖 Documentation

- 要求の絞り込みと HTTP の守りの置き場所を ADR 0017 に記録する ([#401](https://github.com/XeicuLy/zubatto-quiz/pull/401))

## v1.6.0

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.5.0...v1.6.0)

### 🚀 Enhancements

- 最終ランキングのあとに部屋を終えるボタンを出し、全員が答えたことを知らせる ([#382](https://github.com/XeicuLy/zubatto-quiz/pull/382))

### 🩹 Fixes

- 問題セットの編集を 390 px の幅でも使えるようにする ([#381](https://github.com/XeicuLy/zubatto-quiz/pull/381))
- 文言・リンク・404 のタイトル・toast の位置の小さな直しを入れる ([#384](https://github.com/XeicuLy/zubatto-quiz/pull/384))

### 📖 Documentation

- アクセス解析を Workers Analytics Engine で数える判断を ADR に記録する ([#371](https://github.com/XeicuLy/zubatto-quiz/pull/371))
- 脅威モデルの文書と SECURITY.md を作る ([#379](https://github.com/XeicuLy/zubatto-quiz/pull/379))
- ホストの個人情報を持たない判断を ADR 0016 に記録する ([#380](https://github.com/XeicuLy/zubatto-quiz/pull/380))

### ⏪ Reverts

- アクセス解析の ADR 0015 を取り消す ([#373](https://github.com/XeicuLy/zubatto-quiz/pull/373))

## v1.5.0

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.4.0...v1.5.0)

### 🚀 Enhancements

- 問題セットを保存して一覧へ戻れるようにする ([#323](https://github.com/XeicuLy/zubatto-quiz/pull/323))
- ホストの管理者の印と、自分が管理者かを返す API を足す ([#324](https://github.com/XeicuLy/zubatto-quiz/pull/324))
- 問題セットを空の状態から作れるようにする ([#325](https://github.com/XeicuLy/zubatto-quiz/pull/325))
- GitHub のユーザー名でホストを足し・外す管理者の API を作る ([#326](https://github.com/XeicuLy/zubatto-quiz/pull/326))
- 入口のページを作る ([#327](https://github.com/XeicuLy/zubatto-quiz/pull/327))
- 管理者がホストを一覧・追加・外せる画面を作る ([#329](https://github.com/XeicuLy/zubatto-quiz/pull/329))

### 🩹 Fixes

- 失敗の表示を共通の部品にまとめ、ログインが切れたときの導線をそろえる ([#322](https://github.com/XeicuLy/zubatto-quiz/pull/322))
- 部屋の作成の応答を待つあいだに一覧を離れたら、進行画面へ移さない ([#330](https://github.com/XeicuLy/zubatto-quiz/pull/330))

### 📖 Documentation

- 新しいリリースの流れを本番で通して確かめた結果を runbook に残す ([#321](https://github.com/XeicuLy/zubatto-quiz/pull/321))

## v1.4.0

[compare changes](https://github.com/XeicuLy/zubatto-quiz/compare/v1.3.0...v1.4.0)

### 🚀 Enhancements

- 成功を toast で知らせる部品を作る ([#317](https://github.com/XeicuLy/zubatto-quiz/pull/317))

### 📖 Documentation

- デプロイが成功したコミットにタグを打つ流れを ADR 0012 に記録する ([#307](https://github.com/XeicuLy/zubatto-quiz/pull/307))
- ホストの管理者の役割と ADR 0011 の見直しを ADR 0013・0014 に記録する ([#314](https://github.com/XeicuLy/zubatto-quiz/pull/314))

## [1.3.0](https://github.com/XeicuLy/zubatto-quiz/compare/v1.2.1...v1.3.0) (2026-11-12)


### 新機能

* スクショ入りの使い方ページを足す ([#296](https://github.com/XeicuLy/zubatto-quiz/issues/296)) ([b47a169](https://github.com/XeicuLy/zubatto-quiz/commit/b47a169ec96fcf383ff45271b2f4cf2bac33fe41))
* 全ページを検索エンジンに載せない ([#297](https://github.com/XeicuLy/zubatto-quiz/issues/297)) ([eaf6c3d](https://github.com/XeicuLy/zubatto-quiz/commit/eaf6c3db224ceb47908fc11f67b64a52a95eb7f8))

## [1.2.1](https://github.com/XeicuLy/zubatto-quiz/compare/v1.2.0...v1.2.1) (2026-11-07)


### 修正

* ログイン前の経路の本文の大きさを制限する ([#266](https://github.com/XeicuLy/zubatto-quiz/issues/266)) ([9d55d7c](https://github.com/XeicuLy/zubatto-quiz/commit/9d55d7c426ca2127cd5f05343b1c7838d48678bd))
* 依存を更新し、zod と undici の脆弱性を直す ([#259](https://github.com/XeicuLy/zubatto-quiz/issues/259)) ([ab1ae00](https://github.com/XeicuLy/zubatto-quiz/commit/ab1ae0047ff50f156b8c79aedb85c7958425d10f))


### 性能

* React Compiler を本番ビルドとテストに入れる ([#249](https://github.com/XeicuLy/zubatto-quiz/issues/249)) ([9be5d37](https://github.com/XeicuLy/zubatto-quiz/commit/9be5d37f084c510ba26badf828c9af5de66bc54f))

## [1.2.0](https://github.com/XeicuLy/zubatto-quiz/compare/v1.1.0...v1.2.0) (2026-11-03)


### 新機能

* Button を問題セットの編集画面とホストの操作バーで使う ([#197](https://github.com/XeicuLy/zubatto-quiz/issues/197)) ([335440d](https://github.com/XeicuLy/zubatto-quiz/commit/335440db255cf2978c4af3885d57dc9f8f8271cb))
* Button 部品を作り、管理画面とログイン画面で使う ([#195](https://github.com/XeicuLy/zubatto-quiz/issues/195)) ([e05ac1f](https://github.com/XeicuLy/zubatto-quiz/commit/e05ac1f7f35a76209edac419eb21381fc81f465b))
* Card 部品を作り、管理画面とログイン画面で使う ([#200](https://github.com/XeicuLy/zubatto-quiz/issues/200)) ([7147140](https://github.com/XeicuLy/zubatto-quiz/commit/714714037d6bf00bb6838ac70459908ccd024f11))
* ConfirmDialog 部品を作り、3つの確認をそろえる ([#201](https://github.com/XeicuLy/zubatto-quiz/issues/201)) ([75e99f6](https://github.com/XeicuLy/zubatto-quiz/commit/75e99f6363b760beb16fafbf21b33dec7d81bb13))
* Field を問題の編集画面で使う ([#199](https://github.com/XeicuLy/zubatto-quiz/issues/199)) ([25ab4e8](https://github.com/XeicuLy/zubatto-quiz/commit/25ab4e81a73e7afc1e3795698c0da4897f4b206b))
* Field 部品を作り、参加フォームで使う ([#198](https://github.com/XeicuLy/zubatto-quiz/issues/198)) ([64ac147](https://github.com/XeicuLy/zubatto-quiz/commit/64ac147c12082e375ce7afd3ee813f57275e5fc9))

## [1.1.0](https://github.com/XeicuLy/zubatto-quiz/compare/v1.0.0...v1.1.0) (2026-10-31)


### 新機能

* 文字の大きさ・余白・フォーカスリングのトークンを作る ([#185](https://github.com/XeicuLy/zubatto-quiz/issues/185)) ([da4498f](https://github.com/XeicuLy/zubatto-quiz/commit/da4498f10ef92ff70005a69414a95bececde98a9))
* 飾り文字を投影の数字・順位とロゴだけにする ([#193](https://github.com/XeicuLy/zubatto-quiz/issues/193)) ([4662e28](https://github.com/XeicuLy/zubatto-quiz/commit/4662e288d871c1a063ab3ba6b4804fdbc6183550))


### 修正

* 選択肢の白い文字のコントラストを 4.5:1 以上にする ([#192](https://github.com/XeicuLy/zubatto-quiz/issues/192)) ([0bb7b3a](https://github.com/XeicuLy/zubatto-quiz/commit/0bb7b3a45c160435d202d2c87cb33aa236d27847))

## 1.0.0 (2026-10-28)


### 新機能

* ホストが GitHub でログインし、2〜4択の問題セットを作って保存できるようにする ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* ホストが出題・回答の受付・締切・次の問題を1つずつ進められるようにする ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* リロードや通信が切れたあとも、同じ名前と得点で部屋に戻れるようにする ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* 出題・締切・正解発表のときに効果音を鳴らす ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* 問題セットから部屋を作り、参加用の URL と QR コードを出す ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* 回答を1問1回だけ受け付け、正解の早さで点を付け、1秒以内の正解にボーナスを足す ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* 回答者が URL を開いて名前を入れるだけで参加でき、待機画面に参加者を出す ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* 回答者の手元に問題文と選択肢、自分の順位と次の目標を出す ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* 正解と回答の分布、最速の正解者、途中と最終のランキングを出す ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
* 画面ごとにページタイトルを付け、接続や回答の状態を読み上げで伝える ([67872e3](https://github.com/XeicuLy/zubatto-quiz/commit/67872e39ddc89e9b3221e6abf0f313f8bebd7b65))
