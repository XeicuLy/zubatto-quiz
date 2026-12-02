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
.PHONY: dev storybook e2e-serve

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

## 確認 ##
.PHONY: check fmt fmt-check lint tsc test e2e

check: ## CI と同じ確認（整形・lint・型チェック・テスト）をまとめて走らせる。E2E は入らない
	mise exec -- pnpm run fmt:check
	mise exec -- pnpm run lint
	mise exec -- pnpm run tsc
	mise exec -- pnpm run test

fmt: ## 整形する（oxfmt）
	mise exec -- pnpm run fmt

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

## 生成 ##
.PHONY: types db-generate schema guide-shots

# Workers の型（worker-configuration.d.ts）はリポジトリに入れないので、エディタが読めるようここで作る
types: ## エディタ用の Workers の型を作り直す。wrangler.jsonc を変えたら打つ
	mise exec -- pnpm -r --if-present run types

# 生成した SQL は手で直さない（docs/architecture/backend.md の「D1 のスキーマ」）
db-generate: ## D1 のスキーマからマイグレーションを作る。NAME=<名前> が要る（例: make db-generate NAME=add_rooms）
	@test -n "$(NAME)" || { echo 'NAME=<名前> を付ける（例: make db-generate NAME=add_rooms）' >&2; exit 1; }
	mise exec -- pnpm --filter @zubatto-quiz/api run db:generate --name '$(NAME)'

schema: ## protocol の zod から ws.schema.json と openapi.json を書き出す
	mise exec -- pnpm --filter @zubatto-quiz/protocol run schema

# e2e と同じく 4173 で自分のサーバーを立てる
guide-shots: ## /guide の画像を撮り直す。make e2e-serve は止めておく。初回は先に pnpm exec playwright install chromium
	mise exec -- pnpm run guide:shots
