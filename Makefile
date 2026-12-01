# make だけを打つと一覧（help）を出す。一覧は「## 見出し ##」の行と、ターゲットの行末の「## 説明」から作る。
# 「##」の無いターゲットは一覧に出ないので、足したら説明も書く。make は日々の近道で、正本は package.json の pnpm のスクリプト
.DEFAULT_GOAL := help

## はじめに ##
.PHONY: help setup

help: ## このヘルプを出す
	@awk 'BEGIN { FS = ":.*## " } /^## .* ##$$/ { gsub(/^## | ##$$/, ""); printf "\n\033[1m%s\033[0m\n", $$0; next } /^[a-zA-Z0-9_-]+:.*## / { printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# Workers の型（worker-configuration.d.ts）はリポジトリに入れないので、エディタが読めるようここで作る
setup: ## mise でツールを入れ、依存を入れ、エディタ用の Workers の型を作る
	mise install
	mise exec -- pnpm install --frozen-lockfile
	mise exec -- pnpm -r --if-present run types

## 開発 ##
.PHONY: dev

# 当て済みのマイグレーションは飛ばすので、毎回当てても変わらない。.dev.vars が無いとログインできないので、先に止める
dev: ## 開発用のサーバー（http://localhost:5173）。ローカルの D1 にマイグレーションを当ててから vite dev
	@test -f apps/api/.dev.vars || { echo 'apps/api/.dev.vars が無い。README の「開発環境を作る」の手順3で作る' >&2; exit 1; }
	mise exec -- pnpm --filter @zubatto-quiz/api run db:migrate:local
	mise exec -- pnpm --filter @zubatto-quiz/web run dev

## 確認 ##
.PHONY: check fmt lint tsc test e2e

check: ## CI と同じ確認（整形・lint・型チェック・テスト）をまとめて走らせる。E2E は入らない
	mise exec -- pnpm run fmt:check
	mise exec -- pnpm run lint
	mise exec -- pnpm run tsc
	mise exec -- pnpm run test

fmt: ## 整形する（oxfmt）
	mise exec -- pnpm run fmt

lint: ## oxlint と shellcheck を走らせる
	mise exec -- pnpm run lint

tsc: ## 型チェック（ルートと各パッケージ）
	mise exec -- pnpm run tsc

test: ## すべてのテスト（vitest）
	mise exec -- pnpm run test

# 本番と同じビルドを vite preview で動かすので、CSP の _headers も効く
e2e: ## 通しの E2E（Playwright）。初めてのときは先に pnpm exec playwright install chromium
	mise exec -- pnpm run e2e
