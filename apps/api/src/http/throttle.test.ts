import { CLOSE_CODES, MAX_PARTICIPANTS } from '@zubatto-quiz/protocol';
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';

import { fakeLimiter, fetchWithBindings } from '../../test/fake-limiter';
import { loginAs, ORIGIN, resetHosts } from '../../test/host-request';
import { closeOf, newRoom, openSocket } from '../../test/room-socket';

beforeEach(resetHosts);

/** 部屋の DO の名前空間を包み、get で DO の stub を作った回数を数える。stub を作らなければ、DO は呼ばれない */
function spyRoom() {
  const spy = { gets: 0 };
  const room = new Proxy(env.ROOM, {
    get(target, property) {
      if (property === 'get') {
        return (...args: Parameters<typeof target.get>) => {
          spy.gets += 1;
          return target.get(...args);
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { room, spy };
}

/** ブラウザが回答者用の入口を開くときの要求。ip を渡すと、Cloudflare が付ける cf-connecting-ip を付ける */
const playInit = (ip?: string): RequestInit => ({
  headers: { upgrade: 'websocket', origin: ORIGIN, ...(ip === undefined ? {} : { 'cf-connecting-ip': ip }) },
});

/** roomId の部屋の DO が受け付けている接続の本数 */
const acceptedCount = (roomId: string) =>
  runInDurableObject(env.ROOM.get(env.ROOM.idFromString(roomId)), (_instance, state) => state.getWebSockets().length);

const connectionLimit = { code: CLOSE_CODES.connection_limit, reason: 'connection_limit' };

describe('部屋への接続の絞り込み（ADR 0017）', () => {
  it('同じ IP から上限を超えて接続すると、DO を呼ぶ前に、受け入れてから connection_limit で閉じる', async () => {
    const roomId = (await newRoom('alice')).id.toString();
    const { limiter } = fakeLimiter(2);
    const { room, spy } = spyRoom();
    const overrides = { CONNECT_LIMITER: limiter, ROOM: room };

    openSocket(await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, playInit('203.0.113.1')));
    openSocket(await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, playInit('203.0.113.1')));
    expect(spy.gets).toBe(2);

    // HTTP の 429 で断ると、ブラウザには理由のない 1006 にしか見えない。101 で受け入れてから code で閉じる
    const refused = openSocket(await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, playInit('203.0.113.1')));

    expect(await closeOf(refused)).toEqual(connectionLimit);
    expect(spy.gets).toBe(2);
    expect(await acceptedCount(roomId)).toBe(2);
  });

  it('ホスト用の入口も、Cookie を読む前に同じ鍵で数える', async () => {
    const roomId = (await newRoom('alice')).id.toString();
    const { limiter, keys } = fakeLimiter(0);
    const headers = await loginAs('alice');
    headers.set('upgrade', 'websocket');
    headers.set('origin', ORIGIN);
    headers.set('cf-connecting-ip', '203.0.113.2');

    const refused = openSocket(
      await fetchWithBindings({ CONNECT_LIMITER: limiter }, `/rooms/${roomId}/ws/host`, { headers }),
    );

    expect(await closeOf(refused)).toEqual(connectionLimit);
    expect(keys).toEqual(['connect:203.0.113.2']);
    expect(await acceptedCount(roomId)).toBe(0);
  });

  it('IP ごとに別に数える。cf-connecting-ip が無い要求は、まとめて1つの鍵で数える', async () => {
    const roomId = (await newRoom('alice')).id.toString();
    const { limiter, keys } = fakeLimiter(1);
    const overrides = { CONNECT_LIMITER: limiter };

    openSocket(await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, playInit('203.0.113.3')));
    openSocket(await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, playInit('203.0.113.4')));
    openSocket(await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, playInit()));
    const refused = openSocket(await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, playInit()));

    expect(await closeOf(refused)).toEqual(connectionLimit);
    expect(keys).toEqual(['connect:203.0.113.3', 'connect:203.0.113.4', 'connect:unknown', 'connect:unknown']);
  });

  it('よそのオリジンと Upgrade でない要求は、数えずに断る', async () => {
    const roomId = (await newRoom('alice')).id.toString();
    const { limiter, keys } = fakeLimiter(10);
    const overrides = { CONNECT_LIMITER: limiter };

    const crossOrigin = await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, {
      headers: { upgrade: 'websocket', origin: 'https://evil.example' },
    });
    const notUpgrade = await fetchWithBindings(overrides, `/rooms/${roomId}/ws/play`, { headers: { origin: ORIGIN } });

    expect([crossOrigin.status, notUpgrade.status]).toEqual([403, 426]);
    expect(keys).toEqual([]);
  });

  it('本物の binding で、1つの会場の NAT（同じ IP）から5部屋 × 50名が一度に入っても断られない（DD2）', async () => {
    // 窓の境目をまたいでも数が戻るだけなので、通ることは本物の binding で確かめられる。ほかのテストと混ざらない IP にする
    const ip = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
    const roomIds = await Promise.all(Array.from({ length: 5 }, async () => (await newRoom('alice')).id.toString()));

    for (const roomId of roomIds) {
      const responses = await Promise.all(
        Array.from({ length: MAX_PARTICIPANTS }, () => fetchWithBindings({}, `/rooms/${roomId}/ws/play`, playInit(ip))),
      );
      responses.forEach(openSocket);
    }

    // 断られた接続は Worker が閉じ、DO の接続には入らない
    for (const roomId of roomIds) {
      expect(await acceptedCount(roomId)).toBe(MAX_PARTICIPANTS);
    }
  }, 30_000);
});

describe('ログインの開始の絞り込み（ADR 0017）', () => {
  const signIn = (overrides: Partial<Env>, ip?: string) =>
    fetchWithBindings(overrides, '/auth/sign-in/social', {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        'content-type': 'application/json',
        ...(ip === undefined ? {} : { 'cf-connecting-ip': ip }),
      },
      body: JSON.stringify({ provider: 'github', callbackURL: '/admin' }),
    });

  it('同じ IP から上限を超えると、JSON の 429 too_many_requests で断る。IP ごとに別に数える', async () => {
    const { limiter, keys } = fakeLimiter(1);
    const overrides = { LOGIN_LIMITER: limiter };

    expect((await signIn(overrides, '203.0.113.5')).status).toBe(200);
    const refused = await signIn(overrides, '203.0.113.5');
    expect((await signIn(overrides, '203.0.113.6')).status).toBe(200);

    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'too_many_requests' });
    expect(keys).toEqual(['login:203.0.113.5', 'login:203.0.113.5', 'login:203.0.113.6']);
  });

  it('ログインの開始でない /api/auth/* は数えない', async () => {
    const { limiter, keys } = fakeLimiter(0);

    const response = await fetchWithBindings({ LOGIN_LIMITER: limiter }, '/auth/get-session', {});

    expect(response.status).toBe(200);
    expect(keys).toEqual([]);
  });
});

describe('ホストの書き込みの絞り込み（ADR 0017）', () => {
  /** userId のホストとして、同じオリジンの画面から要求を送る */
  async function hostFetch(overrides: Partial<Env>, userId: string, method: string, path: string, body?: unknown) {
    const headers = await loginAs(userId);
    headers.set('origin', ORIGIN);
    headers.set('sec-fetch-site', 'same-origin');
    headers.set('content-type', 'application/json');
    // 同じ IP から送っても、鍵はホストごとに分かれる
    headers.set('cf-connecting-ip', '203.0.113.7');
    return fetchWithBindings(overrides, path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const questionSet = {
    title: '社内クイズ',
    questions: [{ text: '社長の好物は？', choices: ['寿司', '焼肉'], correctIndex: 0, limitMs: 10_000 }],
  };

  it('セッションの user ごとに数え、上限を超えた書き込みは D1 に書く前に JSON の 429 too_many_requests で断る', async () => {
    const { limiter, keys } = fakeLimiter(1);
    const overrides = { WRITE_LIMITER: limiter };

    expect((await hostFetch(overrides, 'alice', 'POST', '/question-sets', questionSet)).status).toBe(201);
    const refused = await hostFetch(overrides, 'alice', 'POST', '/question-sets', questionSet);
    expect((await hostFetch(overrides, 'mallory', 'POST', '/question-sets', questionSet)).status).toBe(201);

    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'too_many_requests' });
    expect(keys).toEqual(['write:alice', 'write:alice', 'write:mallory']);
    const list = await hostFetch(overrides, 'alice', 'GET', '/question-sets');
    expect(((await list.json()) as { questionSets: unknown[] }).questionSets).toHaveLength(1);
  });

  it('GET は数えない', async () => {
    const { limiter, keys } = fakeLimiter(0);

    const response = await hostFetch({ WRITE_LIMITER: limiter }, 'alice', 'GET', '/question-sets');

    expect(response.status).toBe(200);
    expect(keys).toEqual([]);
  });

  it('ログインしていない書き込みは、数えずに 401 で断る（鍵になる user が無い）', async () => {
    const { limiter, keys } = fakeLimiter(10);

    const response = await fetchWithBindings({ WRITE_LIMITER: limiter }, '/question-sets', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(questionSet),
    });

    expect(response.status).toBe(401);
    expect(keys).toEqual([]);
  });
});
