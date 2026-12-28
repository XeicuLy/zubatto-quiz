import type { HttpError } from '@zubatto-quiz/protocol';
import { createMiddleware } from 'hono/factory';

import { createDb } from '@/db';

import { isAllowedSession } from './allowlist';
import { createAuth } from './create-auth';

/** requireHost を通った経路で使える値。ownerId は問題セットと部屋を絞るのに使う */
export type HostEnv = { Bindings: Env; Variables: { ownerId: string } };

/**
 * ホスト用の API の入口。ログイン Cookie のセッションから ownerId を決め、通れなければ 401 を返す。
 * ownerId は Better Auth の user.id で、GitHub のユーザー ID ではない
 */
export const requireHost = createMiddleware<HostEnv>(async (c, next) => {
  const result = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  // 許可リストを要求のたびに確かめ直すので、外したホストは次の要求から通らない。
  // ホスト用の WebSocket は、つなぐときにだけここを通る。操作のたびに D1 を読むと、画面に届くのが遅れるため
  if (!result || !(await isAllowedSession(createDb(c.env.DB), result.user.id, result.session.createdAt))) {
    return c.json({ error: 'unauthorized' } satisfies HttpError, 401);
  }
  c.set('ownerId', result.user.id);
  await next();
});
