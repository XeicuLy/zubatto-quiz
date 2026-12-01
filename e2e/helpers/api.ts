import type { APIResponse, BrowserContext } from '@playwright/test';

/** E2E の画面のオリジン。apps/web の e2e:serve のポートと、apps/api/.dev.vars.e2e の BETTER_AUTH_URL と同じ */
export const E2E_ORIGIN = 'http://localhost:4173';

/**
 * 画面からの書き込みと同じ形で、API へ JSON を POST する。画面で作る手順を確かめない spec の、下ごしらえに使う。
 *
 * context.request はブラウザのページの要求ではないので、ブラウザと違って Origin を付けない。
 * API は Origin のない非 GET を断る（ADR 0017）ので、画面と同じ Origin をここで付ける。
 * playwright.config.ts の extraHTTPHeaders で一律に付けると、ページの要求の本当の Origin まで上書きし、画面の書き込みが通ることを確かめられなくなる
 */
export const postFromScreen = (context: BrowserContext, path: string, data: unknown): Promise<APIResponse> =>
  context.request.post(path, { data, headers: { Origin: E2E_ORIGIN } });
