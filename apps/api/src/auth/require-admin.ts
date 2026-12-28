import type { HttpError } from '@zubatto-quiz/protocol';
import { createMiddleware } from 'hono/factory';

import { createDb } from '@/db';

import { isAdminUser } from './allowlist';
import type { HostEnv } from './require-host';

/** 管理者だけの経路の入口。管理者でないホストには 403 を返す。requireHost が決めた ownerId を使うので、そのあとに置く */
export const requireAdmin = createMiddleware<HostEnv>(async (c, next) => {
  if (!(await isAdminUser(createDb(c.env.DB), c.get('ownerId')))) {
    // 他人のものを 404 にするのは、その ID があることを隠すため。管理者の経路があることは画面から分かるので、隠さず 403 にする
    return c.json({ error: 'forbidden' } satisfies HttpError, 403);
  }
  await next();
});
