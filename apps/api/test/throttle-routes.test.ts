import { CLOSE_CODES } from '@zubatto-quiz/protocol';
import { beforeEach, describe, expect, it } from 'vitest';

import app from '@/index';

import { fakeLimiter, fetchWithBindings } from './fake-limiter';
import { loginAs, ORIGIN, resetHosts } from './host-request';
import { closeOf, openSocket } from './room-socket';

/**
 * 要求の絞り込み（src/http/throttle.ts、ADR 0017）が、数えるべき経路のすべてにかかっていることを確かめる。
 *
 * 経路は app.routes から拾うので、ルートを足すと、ここで自動的に確かめられる。
 * - ホストの書き込み: /api/auth/* を除く、すべての非 GET の経路。セッションの user.id で数える
 * - 部屋への接続: /ws/ の下の GET。IP で数える
 * 絞り込みは本文の検査より前で働くので、経路ごとの要求の例は要らない。ちょうどの回数と鍵の形は src/http/throttle.test.ts で確かめる
 */

const SAFE_METHODS = ['GET', 'HEAD'];

/** app.routes の操作。.use() のミドルウェア（ALL）とバリデーターの重なりは除く */
const operations = [
  ...new Set(app.routes.filter((route) => route.method !== 'ALL').map((route) => `${route.method} ${route.path}`)),
].sort();

/** ホストの書き込み。ログインの開始とログアウトは /api/auth/* で、ログインの開始だけを IP で数える */
const hostWrites = operations.filter((operation) => {
  const [method = '', path = ''] = operation.split(' ');
  return !SAFE_METHODS.includes(method) && !path.startsWith('/api/auth/');
});

/** 部屋への接続の入口 */
const roomEntries = operations.filter((operation) => operation.startsWith('GET /api/rooms/:roomId/ws/'));

/** 経路のパラメータ（:id）を埋めた、実際に送れる経路。/api は fetchWithBindings が付ける */
const concretePath = (path: string) => path.replace(/:\w+/g, 'x').replace(/^\/api/, '');

beforeEach(resetHosts);

describe('絞り込みの登録', () => {
  it('数える経路を拾えている', () => {
    expect(hostWrites).toEqual(
      expect.arrayContaining(['POST /api/question-sets', 'POST /api/rooms', 'DELETE /api/admin/hosts/:githubUserId']),
    );
    expect(roomEntries).toEqual(['GET /api/rooms/:roomId/ws/host', 'GET /api/rooms/:roomId/ws/play']);
  });
});

describe.each(hostWrites)('%s', (operation) => {
  it('上限を超えたホストの書き込みは、経路に届く前に JSON の 429 too_many_requests で断る', async () => {
    const [method = '', path = ''] = operation.split(' ');
    const { limiter, keys } = fakeLimiter(0);
    // 管理者なら、管理者だけの経路の requireAdmin も通る
    const headers = await loginAs('admin');
    headers.set('origin', ORIGIN);
    headers.set('content-type', 'application/json');

    const response = await fetchWithBindings({ WRITE_LIMITER: limiter }, concretePath(path), {
      method,
      headers,
      body: '{}',
    });

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: 'too_many_requests' });
    expect(keys).toEqual(['write:admin']);
  });
});

describe.each(roomEntries)('%s', (operation) => {
  it('上限を超えた接続は、受け入れてから connection_limit で閉じる', async () => {
    const path = operation.split(' ')[1] ?? '';
    const { limiter } = fakeLimiter(0);

    const response = await fetchWithBindings({ CONNECT_LIMITER: limiter }, concretePath(path), {
      headers: { upgrade: 'websocket', origin: ORIGIN },
    });

    expect(await closeOf(openSocket(response))).toEqual({
      code: CLOSE_CODES.connection_limit,
      reason: 'connection_limit',
    });
  });
});
