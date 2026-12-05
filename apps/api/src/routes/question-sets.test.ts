import {
  DEFAULT_LIMIT_MS,
  MAX_QUESTION_SETS_PER_HOST,
  type CreateQuestionSetResponse,
  type HttpError,
  type ListQuestionSetsResponse,
  type QuestionSetDetail,
  type QuestionSetInput,
} from '@zubatto-quiz/protocol';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDb } from '@/db';
import { questionSets } from '@/db/schema';

import { apiRequest, apiRequestAs, loginAs, ORIGIN, resetHosts } from '../../test/host-request';

beforeEach(resetHosts);

const request = (path: string, init?: RequestInit) => apiRequest(`/question-sets${path}`, init);
const requestAs = (userId: string, method: string, path: string, body?: unknown) =>
  apiRequestAs(userId, method, `/question-sets${path}`, body);

/** userId のホストとしてセットを作り、id を返す */
async function createAs(userId: string, input: QuestionSetInput): Promise<string> {
  const response = await requestAs(userId, 'POST', '', input);
  expect(response.status).toBe(201);
  const { id } = await response.json<CreateQuestionSetResponse>();
  return id;
}

const input = {
  title: '忘年会クイズ',
  questions: [
    { text: '社長の好物は？', choices: ['寿司', '焼肉', 'カレー'], correctIndex: 2, limitMs: 10_000 },
    { text: '会社の創立は何年？', choices: ['1999', '2005'], correctIndex: 0, limitMs: 20_000 },
  ],
} satisfies QuestionSetInput;

const SOME_ID = '00000000-0000-4000-8000-000000000000';

describe('ログインしていない人（S1）', () => {
  it.each([
    ['GET', ''],
    ['POST', ''],
    ['GET', `/${SOME_ID}`],
    ['PUT', `/${SOME_ID}`],
    ['DELETE', `/${SOME_ID}`],
  ])('%s %s は 401 を返す', async (method, path) => {
    // 同じオリジンの画面からの要求にして、全体の守り（Origin の確認）ではなく requireHost で止まることを見る
    const response = await request(path, {
      method,
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: method === 'POST' || method === 'PUT' ? '{}' : undefined,
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  });

  it('壊れたログイン Cookie なら 401 を返す', async () => {
    const response = await request('', { headers: { cookie: 'better-auth.session_token=forged' } });

    expect(response.status).toBe(401);
  });
});

describe('保存したセットを取り出して再び使う（F7）', () => {
  it('作ったセットを、一覧と取得で取り出せる', async () => {
    const id = await createAs('alice', input);

    const list = await requestAs('alice', 'GET', '');
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({
      questionSets: [{ id, title: input.title, questionCount: 2, updatedAt: expect.any(String) }],
    } satisfies ListQuestionSetsResponse);

    const detail = await requestAs('alice', 'GET', `/${id}`);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toEqual({ id, ...input });
  });

  it('PUT で題名と問題を入れ替えると、204 を返し、取得すると新しい中身になる', async () => {
    const id = await createAs('alice', input);
    const next = { title: '新年会クイズ', questions: [input.questions[1]] } satisfies QuestionSetInput;

    const response = await requestAs('alice', 'PUT', `/${id}`, next);

    expect(response.status).toBe(204);
    expect(await (await requestAs('alice', 'GET', `/${id}`)).json()).toEqual({ id, ...next });
  });

  it('DELETE で消すと、204 を返し、一覧から消える', async () => {
    const id = await createAs('alice', input);

    const response = await requestAs('alice', 'DELETE', `/${id}`);

    expect(response.status).toBe(204);
    expect(await (await requestAs('alice', 'GET', '')).json()).toEqual({ questionSets: [] });
  });
});

describe('他人のセット（S1・ADR 0002）', () => {
  it('一覧には自分のセットだけが出る', async () => {
    await createAs('alice', input);

    expect(await (await requestAs('mallory', 'GET', '')).json()).toEqual({ questionSets: [] });
  });

  it.each([
    ['GET', undefined],
    ['PUT', { title: '乗っ取り', questions: [input.questions[0]] }],
    ['DELETE', undefined],
  ])('他人のセットへの %s は、ないセットと同じ 404 を返し、セットは変わらない', async (method, body) => {
    const id = await createAs('alice', input);

    const others = await requestAs('mallory', method, `/${id}`, body);
    const missing = await requestAs('mallory', method, `/${SOME_ID}`, body);

    expect(others.status).toBe(404);
    expect(await others.json()).toEqual({ error: 'not_found' });
    // 状態コードも本文も同じにして、セットがあるかどうかを漏らさない
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not_found' });
    expect(await (await requestAs('alice', 'GET', `/${id}`)).json()).toEqual({ id, ...input });
  });
});

describe('ホストごとの問題セットの数の上限（所見 A6）', () => {
  /** alice のセットを上限まで直に入れる。D1 の値の上限（1文に100個）に収まるよう、20行ずつに分ける */
  async function fillAliceToLimit() {
    const rows = Array.from({ length: MAX_QUESTION_SETS_PER_HOST }, (_, i) => ({
      ownerId: 'alice',
      title: `埋めるセット${i + 1}`,
    }));
    for (let i = 0; i < rows.length; i += 20) {
      await createDb(env.DB)
        .insert(questionSets)
        .values(rows.slice(i, i + 20));
    }
  }

  it('上限まで持つホストの POST は 409 limit_reached を返し、セットを作らない', async () => {
    await fillAliceToLimit();

    const response = await requestAs('alice', 'POST', '', input);

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'limit_reached' } satisfies HttpError);
    const { questionSets: listed } = await (await requestAs('alice', 'GET', '')).json<ListQuestionSetsResponse>();
    expect(listed).toHaveLength(MAX_QUESTION_SETS_PER_HOST);
  });

  it('上限でも、持っているセットの PUT は断らない（数は増えない）', async () => {
    await fillAliceToLimit();
    const [first] = await createDb(env.DB).select({ id: questionSets.id }).from(questionSets).limit(1);

    const response = await requestAs('alice', 'PUT', `/${first!.id}`, input);

    expect(response.status).toBe(204);
  });
});

describe('入力の検査（F4・F9）', () => {
  const question = input.questions[0];
  const invalidInputs = [
    ['選択肢が1つ', { ...question, choices: ['寿司'], correctIndex: 0 }],
    ['選択肢が5つ', { ...question, choices: ['1', '2', '3', '4', '5'], correctIndex: 0 }],
    ['正解の番号が選択肢の数を超える', { ...question, choices: ['寿司', '焼肉'], correctIndex: 2 }],
  ] as const;

  it.each(invalidInputs)('%s問題を POST すると 400 を返し、セットを作らない', async (_, invalid) => {
    const response = await requestAs('alice', 'POST', '', { ...input, questions: [invalid] });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request' });
    expect(await (await requestAs('alice', 'GET', '')).json()).toEqual({ questionSets: [] });
  });

  it.each(invalidInputs)('%s問題で PUT すると 400 を返し、セットは変わらない', async (_, invalid) => {
    const id = await createAs('alice', input);

    const response = await requestAs('alice', 'PUT', `/${id}`, { ...input, questions: [invalid] });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request' });
    expect(await (await requestAs('alice', 'GET', `/${id}`)).json()).toEqual({ id, ...input });
  });

  it('制限時間を省いた問題は、10秒で保存する', async () => {
    const { limitMs: _, ...withoutLimit } = question;

    const id = await createAs('alice', { ...input, questions: [withoutLimit] });

    const detail = await (await requestAs('alice', 'GET', `/${id}`)).json<QuestionSetDetail>();
    expect(detail.questions[0]?.limitMs).toBe(DEFAULT_LIMIT_MS);
    expect(DEFAULT_LIMIT_MS).toBe(10_000);
  });

  it('選択肢のコメントは、取得の応答でもそのまま返る（F20）', async () => {
    const withComments = { ...input, questions: [{ ...question, choiceComments: ['', '先週も食べていた', ''] }] };

    const id = await createAs('alice', withComments);

    expect(await (await requestAs('alice', 'GET', `/${id}`)).json()).toEqual({ id, ...withComments });
  });

  it('選択肢と数の違うコメントは 400 を返す', async () => {
    const response = await requestAs('alice', 'POST', '', {
      ...input,
      questions: [{ ...question, choiceComments: ['', ''] }],
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request' });
  });
});

describe('別のオリジンからのフォームの形の要求（S1・ADR 0003）', () => {
  // HTML のフォームが送れる Content-Type。JSON の要求は別のオリジンから送るとプリフライトが要り、CORS を許さないので届かない
  const formContentTypes = [
    ['application/x-www-form-urlencoded', 'title=x'],
    ['multipart/form-data; boundary=x', '--x--'],
    // 本文は JSON として正しくても、Content-Type が text/plain ならフォームから送れる
    ['text/plain', JSON.stringify(input)],
  ];
  const cases = ['POST', 'PUT', 'DELETE'].flatMap((method) =>
    formContentTypes.map(([contentType, body]) => [method, contentType, body] as const),
  );

  it.each(cases)(
    '%s（%s）は、ログイン Cookie が付いていても 403 を返し、セットを変えない',
    async (method, contentType, body) => {
      const id = await createAs('alice', input);
      const headers = await loginAs('alice');
      headers.set('content-type', contentType);
      headers.set('origin', 'https://evil.example');
      headers.set('sec-fetch-site', 'cross-site');

      const response = await request(method === 'POST' ? '' : `/${id}`, { method, headers, body });

      expect(response.status).toBe(403);
      expect(await (await requestAs('alice', 'GET', '')).json()).toEqual({
        questionSets: [expect.objectContaining({ id, title: input.title })],
      });
    },
  );

  it('同じオリジンからの要求は断らない', async () => {
    const headers = await loginAs('alice');
    headers.set('content-type', 'text/plain');
    headers.set('origin', ORIGIN);
    headers.set('sec-fetch-site', 'same-origin');

    const response = await request('', { method: 'POST', headers, body: JSON.stringify(input) });

    // csrf() は通り、JSON でない本文なので入力の検査で 400 になる
    expect(response.status).toBe(400);
  });
});
