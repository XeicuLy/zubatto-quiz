import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDb } from '@/db';

import { allowGithubUser } from '../../test/auth/create-test-auth';
import { mockGithub, sessionCookieOf, signInWithGithub } from '../../test/auth/github-login';
import { apiRequest, loginAs, ORIGIN, resetHosts } from '../../test/host-request';
import { newRoom } from '../../test/room-socket';

/**
 * API の全体の守り（ADR 0017 の H1）を、実際の app に要求を送って確かめる。
 * すべての非 GET の経路にかかっていることは test/route-guards.test.ts が app.routes をたどって確かめるので、
 * ここでは代表の経路で、応答のヘッダー・Origin の比べ方・本文の上限の境目を見る
 */

beforeEach(resetHosts);
afterEach(() => vi.restoreAllMocks());

const KiB = 1024;

/** alice として、同じオリジンの画面から送るときのヘッダー。origin を渡すとその値に、null なら Origin を付けない */
async function aliceHeaders({ origin = ORIGIN }: { origin?: string | null } = {}): Promise<Headers> {
  const headers = await loginAs('alice');
  headers.set('content-type', 'application/json');
  if (origin !== null) {
    headers.set('origin', origin);
  }
  return headers;
}

/** UTF-8 でちょうど size バイトの本文。JSON のあとの空白は、JSON として正しい。日本語は1文字3バイトなので、文字数ではなくバイト数で埋める */
const padded = (json: unknown, size: number) => {
  const text = JSON.stringify(json);
  return text + ' '.repeat(size - new TextEncoder().encode(text).length);
};

/** Content-Length の付かない本文。途中で2つに分けて流す */
const streamOf = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  const middle = Math.floor(bytes.length / 2);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, middle));
      controller.enqueue(bytes.slice(middle));
      controller.close();
    },
  });
};

const questionSet = { title: '本文の上限', questions: [{ text: '1+1は？', choices: ['2', '3'], correctIndex: 0 }] };
const unknownSet = { questionSetId: crypto.randomUUID() };

describe('API の全応答のヘッダー', () => {
  it.each([
    ['200', () => apiRequest('/health'), 200],
    ['401', () => apiRequest('/question-sets'), 401],
    ['404（ない経路）', () => apiRequest('/nope'), 404],
    [
      '403（よそのオリジン）',
      () => apiRequest('/rooms', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' }),
      403,
    ],
    [
      '413（大きすぎる本文）',
      () => apiRequest('/rooms', { method: 'POST', headers: { origin: ORIGIN }, body: 'x'.repeat(5 * KiB) }),
      413,
    ],
  ])('%s の応答にも nosniff と no-store が付く', async (_, send, status) => {
    const response = await send();

    expect(response.status).toBe(status);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('GitHub のログイン（同じオリジンの開始と、Origin のない callback）が通り、ヘッダーを足しても Set-Cookie は全部残る', async () => {
    // ヘッダーを足すとき、Hono は確定した応答を作り直す。Better Auth は1つの応答で複数の Cookie を付けるので、作り直しで落ちないことを見る
    await allowGithubUser(createDb(env.DB), '3001');
    mockGithub(3001);

    const { signIn, callback } = await signInWithGithub();

    expect(signIn.headers.get('x-content-type-options')).toBe('nosniff');
    expect(signIn.headers.getSetCookie().length).toBeGreaterThan(0);
    expect(callback.status).toBe(302);
    expect(callback.headers.get('cache-control')).toBe('no-store');
    expect(sessionCookieOf(callback)).toBeDefined();
    expect(callback.headers.getSetCookie().length).toBeGreaterThan(1);
  });

  it('WebSocket の握手（101）は、そのまま受け付ける', async () => {
    const roomId = (await newRoom('alice')).id.toString();

    const response = await apiRequest(`/rooms/${roomId}/ws/play`, {
      headers: { upgrade: 'websocket', origin: ORIGIN },
    });

    expect(response.status).toBe(101);
    expect(response.webSocket).not.toBeNull();
    response.webSocket?.accept();
    response.webSocket?.close();
  });
});

describe('非 GET の Origin の確認', () => {
  it.each([
    ['Origin がない', null],
    ['Origin が null（サンドボックスの iframe など）', 'null'],
    ['ポートが違う', 'http://localhost:5174'],
    ['scheme が違う', 'https://localhost:5173'],
    ['別のサイト', 'https://evil.example'],
  ])('%s要求は、ログインしていても JSON でも、テキストの 403 で断る', async (_, origin) => {
    const response = await apiRequest('/rooms', {
      method: 'POST',
      headers: await aliceHeaders({ origin }),
      body: JSON.stringify(unknownSet),
    });

    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
  });

  it('同じオリジンの要求は通る（この例は、ない問題セットの 404）', async () => {
    const response = await apiRequest('/rooms', {
      method: 'POST',
      headers: await aliceHeaders(),
      body: JSON.stringify(unknownSet),
    });

    expect(response.status).toBe(404);
  });

  it('GET は Origin を見ない', async () => {
    const response = await apiRequest('/question-sets', {
      headers: await aliceHeaders({ origin: 'https://evil.example' }),
    });

    expect(response.status).toBe(200);
  });

  it.each([
    ['よそのオリジン', 'https://evil.example'],
    ['Origin がない', null],
  ])('ログインの開始（/api/auth/*）も、%sなら Better Auth に届く前に断る', async (_, origin) => {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (origin !== null) {
      headers.set('origin', origin);
    }

    const response = await apiRequest('/auth/sign-in/social', {
      method: 'POST',
      headers,
      body: JSON.stringify({ provider: 'github', callbackURL: '/admin' }),
    });

    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
  });

  it('GitHub からの callback（Origin のない GET）は止めない', async () => {
    const response = await apiRequest('/auth/callback/github?code=x&state=y', { redirect: 'manual' });

    expect(response.status).not.toBe(403);
  });
});

describe('本文の上限', () => {
  it.each([
    ['ちょうど 256 KiB', 256 * KiB, 201],
    ['256 KiB を1バイト超える', 256 * KiB + 1, 413],
  ])('問題セットの作成は、%s（%i バイト）の本文で %i になる', async (_, size, status) => {
    const response = await apiRequest('/question-sets', {
      method: 'POST',
      headers: await aliceHeaders(),
      body: padded(questionSet, size),
    });

    expect(response.status).toBe(status);
  });

  it('問題セットの更新も、256 KiB を超えると 413 になる', async () => {
    const response = await apiRequest(`/question-sets/${crypto.randomUUID()}`, {
      method: 'PUT',
      headers: await aliceHeaders(),
      body: padded(questionSet, 256 * KiB + 1),
    });

    expect(response.status).toBe(413);
  });

  it.each([
    ['ちょうど 4 KiB', 4 * KiB, 404],
    ['4 KiB を1バイト超える', 4 * KiB + 1, 413],
  ])('ほかの経路（部屋の作成）は、%s（%i バイト）の本文で %i になる', async (_, size, status) => {
    const response = await apiRequest('/rooms', {
      method: 'POST',
      headers: await aliceHeaders(),
      body: padded(unknownSet, size),
    });

    expect(response.status).toBe(status);
  });

  it('Content-Length のない本文も数えて、上限を超えたら 413 にする', async () => {
    const response = await apiRequest('/question-sets', {
      method: 'POST',
      headers: await aliceHeaders(),
      body: streamOf(padded(questionSet, 256 * KiB + 1)),
    });

    expect(response.status).toBe(413);
  });

  it('Content-Length のない本文でも、上限の内なら経路まで届く', async () => {
    const response = await apiRequest('/question-sets', {
      method: 'POST',
      headers: await aliceHeaders(),
      body: streamOf(padded(questionSet, 1 * KiB)),
    });

    expect(response.status).toBe(201);
  });

  it('ログインしていなくても、セッションを読む前に 413 で止める', async () => {
    const response = await apiRequest('/question-sets', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: padded(questionSet, 256 * KiB + 1),
    });

    expect(response.status).toBe(413);
  });
});
