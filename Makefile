# make だけを打つと一覧（help）を出す。一覧は「## 見出し ##」の行と、ターゲットの行末の「## 説明」から作る。
# 「##」の無いターゲットは一覧に出ないので、足したら説明も書く。make は日々の近道で、正本は package.json の pnpm のスクリプト
.DEFAULT_GOAL := help

## はじめに ##
.PHONY: help setup

help: ## このヘルプを出す
	@awk 'BEGIN { FS = ":.*## " } /^## .* ##$$/ { gsub(/^## | ##$$/, ""); printf "\n\033[1m%s\033[0m\n", $$0; next } /^[a-zA-Z0-9_-]+:.*## / { printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

setup: ## mise でツールを入れ、依存を入れ、エディタ用の Workers の型を作る
	mise install
	mise exec -- pnpm install --frozen-lockfile
	@$(MAKE) --no-print-directory types

## 開発 ##
.PHONY: dev storybook e2e-serve go-dev

# 当て済みのマイグレーションは飛ばすので、毎回当てても変わらない。.dev.vars が無いとログインできないので、先に止める
dev: ## 開発用のサーバー（http://localhost:5173）。ローカルの D1 にマイグレーションを当ててから vite dev
	@test -f apps/api/.dev.vars || { echo 'apps/api/.dev.vars が無い。README の「開発環境を作る」の手順3で作る' >&2; exit 1; }
	mise exec -- pnpm --filter @zubatto-quiz/api run db:migrate:local
	mise exec -- pnpm --filter @zubatto-quiz/web run dev

storybook: ## UI の部品のカタログ（http://localhost:6006）
	mise exec -- pnpm --filter @zubatto-quiz/web run storybook

# make e2e と make guide-shots も 4173 で自分のサーバーを立てる（playwright.config.ts の reuseExistingServer: false）。これを動かしたままだと落ちるので、先に止める
e2e-serve: ## E2E と同じビルドを vite preview で動かす（http://localhost:4173）。起動のたびに E2E の D1 と DO を空にする
	mise exec -- pnpm --filter @zubatto-quiz/web run e2e:serve

go-dev: ## Go 版の API のサーバー（http://localhost:8080）。止めるときは Ctrl-C
	mise exec -- go -C apps/api-go run ./cmd/api

# contract と loadtest が向けるサーバー。make contract ORIGIN=… のように上書きできる
ORIGIN ?= http://localhost:4173

# ORIGIN の /api/health が応えなければ、案内を出して止める。curl は既定では待つ時間に限りが無く、
# つながったまま応えないサーバーだと黙って待ち続けるので、--max-time で全体の時間を区切る
check_origin = curl -sf --max-time 5 '$(ORIGIN)/api/health' > /dev/null || { echo '$(ORIGIN) が応えない。別のターミナルで make e2e-serve を動かしておく' >&2; exit 1; }

## 確認 ##
.PHONY: check fmt fmt-check lint tsc test e2e contract go-check go-test

check: ## CI と同じ確認（整形・lint・型チェック・テスト）をまとめて走らせる。E2E は入らない
	mise exec -- pnpm run fmt:check
	mise exec -- pnpm run lint
	mise exec -- pnpm run tsc
	mise exec -- pnpm run test
	@$(MAKE) --no-print-directory go-check

fmt: ## 整形する（oxfmt と gofmt）
	mise exec -- pnpm run fmt
	mise exec -- gofmt -w apps/api-go

fmt-check: ## 整形のずれを確かめるだけで、書き換えない
	mise exec -- pnpm run fmt:check

lint: ## oxlint と shellcheck を走らせる
	mise exec -- pnpm run lint

tsc: ## 型チェック（ルートと各パッケージ）
	mise exec -- pnpm run tsc

# P= は各 vitest config の name: api・api-bundle・web・protocol・scoring・contract・docs・loadtest・release
test: ## テスト（vitest）。P=<project> で1つだけ（例: make test P=scoring）
	mise exec -- pnpm run test $(if $(P),--project '$(P)',)

# 本番と同じビルドを vite preview で動かすので、CSP の _headers も効く。サーバーは自分で 4173 に立てる
e2e: ## 通しの E2E（Playwright）。make e2e-serve は止めておく。初回は先に pnpm exec playwright install chromium
	mise exec -- pnpm run e2e

# CONTRACT_ORIGIN が無いとシナリオは黙って飛ばされ、成功に見える。だからサーバーが応えるのを確かめてから、必ず付けて走らせる
contract: ## 契約テストをサーバーに向けて走らせる。先に別のターミナルで make e2e-serve（ORIGIN= で向け先を変える）
	@$(check_origin)
	CONTRACT_ORIGIN='$(ORIGIN)' mise exec -- pnpm run test --project contract

# gofmt は -d で見る。-l は、ずれがあっても成功で終わる
go-check: ## Go 版の整形・go vet・テストをまとめて確かめる。make check にも入っている
	mise exec -- gofmt -d apps/api-go
	mise exec -- go -C apps/api-go vet ./...
	@$(MAKE) --no-print-directory go-test

go-test: ## Go 版のテストだけを走らせる
	mise exec -- go -C apps/api-go test ./...

## 生成 ##
.PHONY: types db-generate schema guide-shots

# Workers の型（worker-configuration.d.ts）はリポジトリに入れないので、エディタが読めるようここで作る
types: ## エディタ用の Workers の型を作り直す。wrangler.jsonc を変えたら打つ
	mise exec -- pnpm -r --if-present run types

# 生成した SQL は手で直さない（docs/architecture/backend.md の「データの置き場所」）
db-generate: ## D1 のスキーマからマイグレーションを作る。NAME=<名前> が要る（例: make db-generate NAME=add_rooms）
	@test -n "$(NAME)" || { echo 'NAME=<名前> を付ける（例: make db-generate NAME=add_rooms）' >&2; exit 1; }
	mise exec -- pnpm --filter @zubatto-quiz/api run db:generate --name '$(NAME)'

schema: ## protocol の zod から ws.schema.json と openapi.json を書き出す
	mise exec -- pnpm --filter @zubatto-quiz/protocol run schema

# e2e と同じく 4173 で自分のサーバーを立てる
guide-shots: ## /guide の画像を撮り直す。make e2e-serve は止めておく。初回は先に pnpm exec playwright install chromium
	mise exec -- pnpm run guide:shots

## 運用・本番を読む ##
.PHONY: logs-api logs-web host-data-check

# 本番に書き込むコマンド（deploy:*・db:migrate:remote・host-data:scrub）は載せない。手順書（docs/runbooks/）どおり pnpm で打つ
# ログは >>（追記）で書く。> だと名前がぶつかったとき前のログが消える。-s で pnpm 自身の出力をファイルに混ぜない（docs/runbooks/logs.md）
logs-api: ## 本番につなぎ、API の Worker のログを logs/ に残す（Ctrl-C で止める）。先に wrangler login。最後の記録から7日は消さない
	mkdir -p logs
	mise exec -- pnpm -s run logs:api >> "logs/api-$$(date +%Y%m%d-%H%M%S).json"

logs-web: ## 本番につなぎ、web の Worker のログを logs/ に残す（Ctrl-C で止める）。先に wrangler login。最後の記録から7日は消さない
	mkdir -p logs
	mise exec -- pnpm -s run logs:web >> "logs/web-$$(date +%Y%m%d-%H%M%S).json"

# 何も付けない host-data:check は apps/api/.wrangler/state を読むが、make dev の D1 は apps/web/.wrangler/state にある。
# 本番は REMOTE=1 のときだけ。REMOTE=0 も $(if) では真になるので、1 以外の値は入口で止める（docs/runbooks/host-data.md）
host-data-check: ## D1 にホストの個人情報が残っていないか読む（SELECT だけ）。既定は make dev の D1、REMOTE=1 で本番につなぐ
	@case '$(REMOTE)' in ''|1) ;; *) echo 'REMOTE は 1 だけを受け取る（本番を読むときは make host-data-check REMOTE=1）' >&2; exit 1;; esac
	mise exec -- pnpm --filter @zubatto-quiz/api run host-data:check $(if $(REMOTE),--remote,--local --persist-to ../web/.wrangler/state)

## 負荷 ##
.PHONY: loadtest

ROOMS ?= 1
BOTS ?= 20

# Cookie は環境変数だけで受け取る。$$ でシェルの変数として読み、make の変数・引数・出力には入れない（tools/loadtest/README.md の「秘密の扱い」）。
# 表だけを標準出力に出すため、コマンド行を出さず（@）pnpm も黙らせる（-s）。make loadtest > result.md で表だけが残る
loadtest: ## リハーサル用のボット。先に make e2e-serve と、環境変数 ZUBAKUI_HOST_COOKIE。ROOMS= BOTS= ORIGIN= で変える（既定 1部屋・20体）
	@$(check_origin)
	@test -n "$$ZUBAKUI_HOST_COOKIE" || { echo 'ZUBAKUI_HOST_COOKIE を環境変数で渡す。取り方は tools/loadtest/README.md の「手元で試す」' >&2; exit 1; }
	@mise exec -- pnpm -s --filter @zubatto-quiz/loadtest start --origin '$(ORIGIN)' --rooms '$(ROOMS)' --bots '$(BOTS)'
