import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { apiWorker } from './api-worker.ts';
import { reactCompilerOptions } from './react-compiler.ts';
import { stripHtmlComments } from './strip-html-comments.ts';

/** E2E のローカルの D1 と DO の置き場所。package.json の e2e:serve が、毎回空にしてからマイグレーションを当てる */
const E2E_STATE_PATH = '.wrangler/e2e';

export default defineConfig(({ command, mode, isPreview }) => ({
  plugins: [
    // react より前に置く。src/routes から src/routeTree.gen.ts を作り、ルートごとにコードを分ける
    // テストのファイル（*.test.tsx）は経路にしない
    tanstackRouter({ target: 'react', autoCodeSplitting: true, routeFileIgnorePattern: String.raw`\.test\.` }),
    // Compiler は画面の環境（consumer が client）だけにかかる。同じ Vite で作る API と画面の Worker はメモ化しない
    react({ compiler: reactCompilerOptions }),
    tailwindcss(),
    // vite dev 1つで、画面の Worker と API の Worker（部屋の DO を含む）を動かす（ADR 0006）
    // vite dev の API の Worker は、Swagger UI を足した開発の入口で動かす（api-worker.ts）
    // e2e:serve（CLOUDFLARE_ENV=e2e、--mode e2e）では、両方の Worker を wrangler.jsonc の env.e2e で作る。
    // E2E のローカルの D1 と部屋の DO は、vite dev のもの（.wrangler/state）とは別の場所に置き、開発のデータを汚さない
    cloudflare({
      auxiliaryWorkers: [apiWorker({ command, isPreview })],
      persistState: mode === 'e2e' ? { path: E2E_STATE_PATH } : true,
    }),
    // ビルドした index.html から HTML のコメントを消す。Vite は HTML を minify しないので、設計のメモが Elements に出てしまう
    stripHtmlComments(),
  ],
  // @/ はこのアプリの src/（ADR 0007）。alias ではなく、import する側のファイルに一番近い tsconfig の paths で解決する。
  // この Vite は API の Worker（auxiliaryWorkers）も作るので、alias で @ を apps/web/src に向けると、API の @/ まで web を指してしまう
  resolve: { tsconfigPaths: true },
  build: {
    // 小さなファイル（日本語フォントの一部など）を data: の URL で CSS や JS に埋め込まない。
    // CSP の default-src 'self' は data: を許さないので、埋め込むとそのフォントや画像が読めなくなる（ADR 0004）
    assetsInlineLimit: 0,
  },
}));
