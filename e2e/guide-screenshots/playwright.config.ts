import { defineConfig } from '@playwright/test';

import base from '../../playwright.config';

/** 使い方のページの画像を撮る設定（pnpm run guide:shots） */
// 撮るファイルの名前を *.spec.ts にしないので、CI の E2E には入らない
export default defineConfig(base, {
  testDir: '.',
  testMatch: 'capture.ts',
  reporter: 'list',
});
