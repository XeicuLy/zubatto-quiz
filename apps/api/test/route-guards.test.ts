import { describe, expect, it } from 'vitest';

import { apiGuards, maxBodyBytes } from '@/http/guards';
import app from '@/index';

// openapi.json は protocol の zod から書き出したもの（ADR 0011）。packages/protocol は exports に載せていないので、ファイルを直に読む
import openapi from '../../../packages/protocol/schema/openapi.json';
import { apiRequest, ORIGIN } from './host-request';

/**
 * API の全体の守り（http/guards.ts、ADR 0017 の H1）が、すべての非 GET の経路にかかっていることを確かめる。
 *
 * 経路は app.routes から拾うので、ルートを足すと、ここで自動的に確かめられる。守りは認証より前で働くので、経路ごとの要求の例は要らない。
 * 守りをルートごとの .use() に移したり、ルートを守りより先に登録したりすると落ちる。
 * 境目の値と応答の中身は src/http/guards.test.ts で確かめる
 */

/** 状態を変えない方法。守りの Origin の確認がかからない */
const SAFE_METHODS = ['GET', 'HEAD'];

/** app.routes にある非 GET の操作。.use() のミドルウェア（ALL）とバリデーターの重なりは除く */
const writeOperations = [
  ...new Set(
    app.routes
      .filter((route) => route.method !== 'ALL' && !SAFE_METHODS.includes(route.method))
      .map((route) => `${route.method} ${route.path}`),
  ),
].sort();

/** 経路のパラメータ（:id）とワイルドカード（*）を埋めた、実際に送れる経路 */
const concretePath = (path: string) => path.replace(/:\w+/g, 'x').replaceAll('*', 'x');

/** 経路に送る要求。守りより先で止まらないよう、JSON の Content-Type を付ける */
const send = (operation: string, headers: Record<string, string>, body = '{}') => {
  const [method = '', path = ''] = operation.split(' ');
  return apiRequest(concretePath(path).replace(/^\/api/, ''), {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });
};

describe('全体の守りの登録', () => {
  it('apiGuards は、どのルートよりも先に、/api/ の下のすべての方法へ登録されている', () => {
    const first = app.routes.slice(0, apiGuards.length);

    expect(first.map((route) => route.handler)).toEqual([...apiGuards]);
    expect(first.map(({ method, path }) => `${method} ${path}`)).toEqual(apiGuards.map(() => 'ALL /api/*'));
  });

  it('非 GET の経路を拾えている（ログインの開始と、ホストの書き込み）', () => {
    expect(writeOperations).toEqual(
      expect.arrayContaining(['POST /api/auth/*', 'POST /api/question-sets', 'DELETE /api/admin/hosts/:githubUserId']),
    );
  });
});

/**
 * 守りが断った応答は、テキストで返す。JSON の 403 forbidden は「管理者でない」の意味に取っておく（ADR 0014）ので、
 * 守りを経路ごとに作り直して JSON で返すと、画面と Go 版が2つの 403 を見分けられなくなる
 */
const expectText = (response: Response) => expect(response.headers.get('content-type')).toMatch(/^text\/plain\b/);

describe.each(writeOperations)('%s', (operation) => {
  it('よそのオリジンからの要求は、テキストの 403 で断る', async () => {
    const response = await send(operation, { origin: 'https://evil.example' });

    expect(response.status).toBe(403);
    expectText(response);
  });

  it('Origin のない要求は、テキストの 403 で断る', async () => {
    const response = await send(operation, {});

    expect(response.status).toBe(403);
    expectText(response);
  });

  it('上限を1バイト超える本文は、テキストの 413 で断る', async () => {
    const path = operation.split(' ')[1] ?? '';

    const response = await send(operation, { origin: ORIGIN }, ' '.repeat(maxBodyBytes(concretePath(path)) + 1));

    expect(response.status).toBe(413);
    expectText(response);
  });

  it('同じオリジンの小さな本文は、守りを通って経路まで届く', async () => {
    const response = await send(operation, { origin: ORIGIN });

    expect(response.status).not.toBe(403);
    expect(response.status).not.toBe(413);
  });
});

/** openapi.json の非 GET の操作と、そこに書いた本文の上限 */
const specLimits = Object.entries(openapi.paths as Record<string, Record<string, unknown>>).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => ['post', 'put', 'patch', 'delete'].includes(method))
    .map(([method, operation]) => ({
      operation: `${method.toUpperCase()} ${path}`,
      path,
      limit: (operation as { 'x-body-limit-bytes'?: unknown })['x-body-limit-bytes'],
    })),
);

describe('openapi.json の本文の上限（Go 版との約束、ADR 0008）', () => {
  it.each(specLimits)('$operation の x-body-limit-bytes は、守りの上限と同じ', ({ path, limit }) => {
    expect(limit).toBe(maxBodyBytes(path.replace(/\{\w+\}/g, 'x')));
  });
});
