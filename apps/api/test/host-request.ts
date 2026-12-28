import { env, exports } from 'cloudflare:workers';

import { createDb } from '@/db';
import { hostAllowlist, user } from '@/db/schema';

import { allowGithubUser, createTestAuth, insertGithubUser } from './auth/create-test-auth';

/**
 * D1 を空にして、3人のホストを入れ直す。beforeEach で呼ぶ（D1 はテストの間で空にならない）。
 * admin は管理者。alice と mallory はふつうのホストで、mallory が alice のセットに手を出そうとする
 */
export async function resetHosts(): Promise<void> {
  const db = createDb(env.DB);
  await db.delete(user);
  await db.delete(hostAllowlist);
  for (const [userId, githubUserId, admin] of [
    ['admin', '1000', true],
    ['alice', '1001', false],
    ['mallory', '1002', false],
  ] as const) {
    await insertGithubUser(db, { userId, githubUserId });
    await allowGithubUser(db, githubUserId, { admin });
  }
}

/** userId のホストのログイン Cookie を作る */
export async function loginAs(userId: string): Promise<Headers> {
  const { test } = await createTestAuth(env);
  return test.getAuthHeaders({ userId });
}

/** 画面の Worker のオリジン（vitest.config.ts の BETTER_AUTH_URL）。転送された要求の URL は、このオリジンになる */
export const ORIGIN = 'http://localhost:5173';

/** API の Worker へ、画面の Worker から転送されたのと同じ形で要求を送る。path は /api のあとに続ける */
export const apiRequest = (path: string, init?: RequestInit) => exports.default.fetch(`${ORIGIN}/api${path}`, init);

/** userId のホストとして、同じオリジンの画面から要求を送る。body は JSON にして送る */
export async function apiRequestAs(userId: string, method: string, path: string, body?: unknown) {
  const headers = await loginAs(userId);
  // ブラウザは GET 以外の要求に、この2つを付ける。ないと、同じオリジンの要求でも csrf() に断られる
  headers.set('origin', ORIGIN);
  headers.set('sec-fetch-site', 'same-origin');
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return apiRequest(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
