import type { BrowserContext, Cookie } from '@playwright/test';

import { E2E_LOGIN_PATH } from '../../apps/api/test/e2e-login-path';

/** そのブラウザのコンテキストを、新しいホストとしてログインさせる。GitHub は通らない。name を渡さなければ、ID が名前になる */
export async function loginAsHost(
  context: BrowserContext,
  options: { name?: string; admin?: boolean } = {},
): Promise<void> {
  const response = await context.request.post(E2E_LOGIN_PATH, { data: options });
  if (!response.ok()) {
    throw new Error(`E2E 用のログインに失敗しました: ${response.status()} ${await response.text()}`);
  }
  const { cookies } = (await response.json()) as { cookies: Cookie[] };
  await context.addCookies(cookies);
}
