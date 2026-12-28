import { Hono } from 'hono';
import * as z from 'zod';

import { createDb } from '@/db';
import app from '@/index';

import { allowGithubUser, createTestAuth, insertGithubUser } from './auth/create-test-auth';
import { E2E_LOGIN_PATH } from './e2e-login-path';
import { addSwaggerRoutes } from './swagger-routes';

// E2E 専用の API の Worker の入口。wrangler.jsonc の env.e2e の main だけがこのファイルを指す。
// 本番の app に、ホストとしてログインする経路と Swagger UI を足す。
// 実行時の環境変数で止める作りにはしない。設定の誤りひとつで、本番に抜け道が開くため

// wrangler は main の export から DO のクラスを探す
export { RoomDurableObject } from '@/room/room-do';

const e2e = new Hono<{ Bindings: Env }>();

/** ログインの本文。name を渡さなければ ID を名前にし、admin が true なら管理者にする。形が違えば、渡さなかったことにする */
const loginBodySchema = z.object({ name: z.string().optional(), admin: z.boolean().optional() }).catch({});

// 呼ぶたびに新しいホストを作り、前の回の問題セットが見えないようにする。
// セッションは本番と同じ設定で作るので、許可リストの確認も通る。cookies は Playwright の context.addCookies にそのまま渡せる
e2e.post(E2E_LOGIN_PATH, async (c) => {
  const db = createDb(c.env.DB);
  const userId = crypto.randomUUID();
  // 本物の GitHub の ID と同じく数字だけにする。管理画面から外す経路は、数字だけの ID しか受け付けない。
  // 64ビットの乱数なので、並んで走るテストの間で重ならない
  const [random = 0n] = crypto.getRandomValues(new BigUint64Array(1));
  const githubUserId = random.toString();
  const { name, admin } = loginBodySchema.parse(await c.req.json().catch(() => ({})));
  await insertGithubUser(db, { userId, githubUserId, name });
  await allowGithubUser(db, githubUserId, { admin });

  const { test } = await createTestAuth(c.env);
  const cookies = await test.getCookies({ userId, domain: new URL(c.env.BETTER_AUTH_URL).hostname });
  // githubUserId は、契約テストが、許可リストの中で自分のホストを見分けるのに使う
  return c.json({ cookies, githubUserId });
});

// HTTP API の仕様を見る Swagger UI。開発の入口（dev-entry.ts）と同じ経路を足す
addSwaggerRoutes(e2e);

e2e.route('/', app);

export default e2e;
