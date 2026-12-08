import { Hono } from 'hono';

import { createAuth } from './auth/create-auth';
import { apiGuards } from './http/guards';
import { throttleLogin } from './http/throttle';
import { adminHostRoutes } from './routes/admin-hosts';
import { meRoutes } from './routes/me';
import { questionSetRoutes } from './routes/question-sets';
import { roomRoutes } from './routes/rooms';
import { wsRoutes } from './routes/ws';

// wrangler は main の export から DO のクラスを探す
export { RoomDurableObject } from './room/room-do';

// API と WebSocket の経路は、すべて /api/ の下に置く（ADR 0006）
const app = new Hono<{ Bindings: Env }>().basePath('/api');

// 応答のヘッダー・非 GET の Origin の確認・本文の上限（ADR 0017）。どのルートよりも先に置く（test/route-guards.test.ts）
app.use(...apiGuards);

app.get('/health', (c) => c.json({ ok: true }));

// ログインの開始を IP ごとに数える（ADR 0017）。Better Auth の手前で断る
app.use('/auth/sign-in/*', throttleLogin);

// GitHub のログイン・コールバック・ログアウト・セッションの取得（ADR 0003）。非 GET の Origin と本文の上限は、上の apiGuards が先に確かめる
app.on(['GET', 'POST'], '/auth/*', (c) => createAuth(c.env).handler(c.req.raw));

app.route('/me', meRoutes);
// 管理者だけの経路（ADR 0013）。/admin/ の下に足す経路は、どれも csrf()・requireHost・requireAdmin を通す（test/admin-routes.test.ts）
app.route('/admin/hosts', adminHostRoutes);
app.route('/question-sets', questionSetRoutes);
// roomRoutes の csrf() と requireHost は /api/rooms/* の全体にかかる。WebSocket の入口を先に置き、
// 回答者用の入口が requireHost に止められないようにする。入口の応答を返せば、あとのミドルウェアは動かない
app.route('/rooms/:roomId/ws', wsRoutes);
app.route('/rooms', roomRoutes);

export default app;
