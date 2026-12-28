import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';

import { requireHost, type HostEnv } from '@/auth/require-host';
import { isSameOrigin } from '@/http/guards';
import { throttleConnections } from '@/http/throttle';
import { refuseConnection, roomRequest } from '@/room/connections';

type WsEnv = { Bindings: Env; Variables: HostEnv['Variables'] & { room: DurableObjectStub } };

/** Origin が画面の Worker のオリジンと同じでなければ、403 で断る。Origin のない要求も断る */
// 握手は GET なので、http/guards.ts は Origin を見ない。Cookie の SameSite=Lax も、同じサイトの別のオリジン
// （同じアカウントの別の Worker など）は止められないので、ここが主な守りになる
const requireSameOrigin = createMiddleware<WsEnv>(async (c, next) => {
  if (!isSameOrigin(c)) {
    return c.body(null, 403);
  }
  await next();
});

/** WebSocket の Upgrade の要求でなければ 426 で断る */
const requireUpgrade = createMiddleware<WsEnv>(async (c, next) => {
  if (c.req.header('upgrade') !== 'websocket') {
    return c.body(null, 426);
  }
  await next();
});

/** 部屋の ID の形。POST /api/rooms が返す id.toString() と同じ、64桁の小文字の16進 */
const ROOM_ID = /^[0-9a-f]{64}$/;

/** 経路の部屋 ID から部屋の DO を決める。形が違う ID と、この名前空間で作られていない ID は、ない部屋として 4404 で閉じる */
const requireRoom = createMiddleware<WsEnv>(async (c, next) => {
  const roomId = c.req.param('roomId') ?? '';
  if (!ROOM_ID.test(roomId)) {
    return refuseConnection('room_not_found');
  }
  // 形が正しくても、別の名前空間の ID は idFromString で例外になる
  let id: DurableObjectId;
  try {
    id = c.env.ROOM.idFromString(roomId);
  } catch {
    return refuseConnection('room_not_found');
  }
  c.set('room', c.env.ROOM.get(id));
  await next();
});

/** 部屋の WebSocket の入口。本数の上限と、ホストが部屋の持ち主かどうかは、DO が確かめる */
// 軽い順に並べ、Cookie を読む前に Origin を、DO を呼ぶ前に接続の数を確かめる
export const wsRoutes = new Hono<WsEnv>()
  .use(requireSameOrigin, requireUpgrade, throttleConnections, requireRoom)
  // ホスト用。Cookie のセッションから ownerId を決めて DO に渡す
  .get('/host', requireHost, (c) => c.var.room.fetch(roomRequest({ role: 'host', ownerId: c.var.ownerId })))
  // 回答者用。Cookie を読まず、DO にも渡さない。回答者は最初のメッセージの join か resume で名乗る
  .get('/play', (c) => c.var.room.fetch(roomRequest({ role: 'player' })));
