import type { MeResponse } from '@zubatto-quiz/protocol';
import { Hono } from 'hono';

import { isAdminUser } from '@/auth/allowlist';
import { requireHost, type HostEnv } from '@/auth/require-host';
import { createDb } from '@/db';

/** ログインしているホスト自身のことを返す HTTP API。画面が管理者向けのリンクを出すかを決めるためで、守りの本体は requireAdmin */
export const meRoutes = new Hono<HostEnv>().use(requireHost).get('/', async (c) => {
  const isAdmin = await isAdminUser(createDb(c.env.DB), c.get('ownerId'));
  return c.json({ isAdmin } satisfies MeResponse);
});
