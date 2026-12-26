import {
  createRoomResponseSchema,
  listRoomsResponseSchema,
  MAX_ROOMS_PER_HOST,
  type CreateQuestionSetResponse,
  type CreateRoomResponse,
  type HttpError,
  type QuestionSetInput,
} from '@zubatto-quiz/protocol';
import { listDurableObjectIds, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDb } from '@/db';
import { rooms } from '@/db/schema';
import { getQuestionSet } from '@/question-sets/repository';

import { apiRequest, apiRequestAs, loginAs, ORIGIN, resetHosts } from '../../test/host-request';
import { connectHost, joinPlayer } from '../../test/room-socket';

beforeEach(resetHosts);

const input = {
  title: '忘年会クイズ',
  questions: [
    { text: '社長の好物は？', choices: ['寿司', '焼肉', 'カレー'], correctIndex: 2, limitMs: 10_000 },
    { text: '会社の創立は何年？', choices: ['1999', '2005'], correctIndex: 0, limitMs: 20_000 },
  ],
} satisfies QuestionSetInput;

const SOME_ID = '00000000-0000-4000-8000-000000000000';

/** userId のホストとして問題セットを作り、id を返す */
async function createSetAs(userId: string, set: QuestionSetInput = input): Promise<string> {
  const response = await apiRequestAs(userId, 'POST', '/question-sets', set);
  expect(response.status).toBe(201);
  return (await response.json<CreateQuestionSetResponse>()).id;
}

/** userId のホストとして部屋を作る */
const createRoomAs = (userId: string, body: unknown) => apiRequestAs(userId, 'POST', '/rooms', body);

/** userId のホストとして部屋を作り、部屋の ID を返す */
async function createRoomIdAs(userId: string, setId: string): Promise<string> {
  const response = await createRoomAs(userId, { questionSetId: setId });
  expect(response.status).toBe(201);
  return (await response.json<CreateRoomResponse>()).roomId;
}

/** userId のホストとして部屋の一覧を読む */
async function listRoomsAs(userId: string) {
  const response = await apiRequestAs(userId, 'GET', '/rooms');
  expect(response.status).toBe(200);
  return listRoomsResponseSchema.parse(await response.json()).rooms;
}

/** D1 の rooms の行を、部屋の ID の順に読む */
const roomRows = () =>
  createDb(env.DB).select({ id: rooms.id, ownerId: rooms.ownerId }).from(rooms).orderBy(asc(rooms.id));

const roomStub = (roomId: string) => env.ROOM.get(env.ROOM.idFromString(roomId));

/** roomId の部屋を、持ち主のホストの接続から終える */
async function endRoom(roomId: string, ownerId = 'alice') {
  const host = await connectHost(roomStub(roomId), ownerId);
  host.ws.send(JSON.stringify({ type: 'endRoom' }));
  await host.closed;
}

/** roomId の部屋の DO に入っている部屋と問題を読む。roomId から DO に戻れることも、ここで確かめる */
const readRoom = (roomId: string) =>
  runInDurableObject(env.ROOM.get(env.ROOM.idFromString(roomId)), (_instance, state) => {
    const { sql } = state.storage;
    return {
      room: sql.exec('SELECT owner_id, title, phase FROM room').toArray(),
      questions: sql
        .exec<{ id: string; text: string; choices: string; correct_index: number; limit_ms: number }>(
          'SELECT id, text, choices, correct_index, limit_ms FROM questions ORDER BY position',
        )
        .toArray()
        .map(({ id, text, choices, correct_index, limit_ms }) => ({
          id,
          text,
          choices: JSON.parse(choices) as string[],
          correctIndex: correct_index,
          limitMs: limit_ms,
        })),
    };
  });

describe('部屋の作成（F1・ADR 0002）', () => {
  it('自分の問題セットから部屋を作ると、201 と部屋の ID と参加用の URL を返す', async () => {
    const setId = await createSetAs('alice');

    const response = await createRoomAs('alice', { questionSetId: setId });

    expect(response.status).toBe(201);
    const body = createRoomResponseSchema.parse(await response.json());
    expect(body.joinUrl).toBe(`${ORIGIN}/r/${body.roomId}`);
  });

  it('部屋の DO に、持ち主と、D1 の問題セットの全体（正解と問題の id を含む）を写す', async () => {
    const setId = await createSetAs('alice');

    const { roomId } = await (await createRoomAs('alice', { questionSetId: setId })).json<CreateRoomResponse>();

    const stored = await getQuestionSet(createDb(env.DB), { ownerId: 'alice', setId });
    expect(await readRoom(roomId)).toEqual({
      room: [{ owner_id: 'alice', title: input.title, phase: 'lobby' }],
      questions: stored?.questions,
    });
  });

  it('部屋の ID は推測できない。同じセットから作っても、毎回ちがう64桁の16進になる（S3）', async () => {
    const setId = await createSetAs('alice');

    const roomIds = await Promise.all(
      Array.from({ length: 3 }, async () => {
        const response = await createRoomAs('alice', { questionSetId: setId });
        return (await response.json<CreateRoomResponse>()).roomId;
      }),
    );

    expect(new Set(roomIds).size).toBe(roomIds.length);
    for (const roomId of roomIds) {
      expect(roomId).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('作った部屋を、持ち主の行として D1 に残す（ADR 0018）', async () => {
    const setId = await createSetAs('alice');

    const roomId = await createRoomIdAs('alice', setId);

    expect(await roomRows()).toEqual([{ id: roomId, ownerId: 'alice' }]);
  });

  it('作れなかったときは、D1 に行を残さない', async () => {
    await createSetAs('alice');

    const response = await createRoomAs('alice', { questionSetId: SOME_ID });

    expect(response.status).toBe(404);
    expect(await roomRows()).toEqual([]);
  });
});

describe('部屋の一覧（ADR 0018）', () => {
  it('自分の開いている部屋を、作った新しい順に、部屋の今の状態の要約と参加者の数つきで返す', async () => {
    const setId = await createSetAs('alice');
    const first = await createRoomIdAs('alice', setId);
    const second = await createRoomIdAs('alice', setId);
    await joinPlayer(roomStub(first), 'たろう');

    const listed = await listRoomsAs('alice');

    expect(listed.map((room) => room.roomId)).toEqual([second, first]);
    expect(listed[1]).toMatchObject({
      room: { title: input.title, questionCount: 2, phase: 'lobby', questionIndex: null },
      participantCount: 1,
    });
    expect(Date.parse(listed[0]!.createdAt)).toBeGreaterThanOrEqual(Date.parse(listed[1]!.createdAt));
  });

  it('開いている部屋が無ければ、空の並びを返す', async () => {
    expect(await listRoomsAs('alice')).toEqual([]);
  });

  it('ほかのホストの部屋は出さない（S1）', async () => {
    const setId = await createSetAs('alice');
    await createRoomIdAs('alice', setId);

    expect(await listRoomsAs('mallory')).toEqual([]);
  });

  it('D1 の行が他人の部屋を指していても、部屋の DO が持ち主を確かめて出さず、その行を消す（S1）', async () => {
    const setId = await createSetAs('alice');
    const roomId = await createRoomIdAs('alice', setId);
    // owner_id の外部キーを満たすよう、mallory の user の行を作っておく
    await createSetAs('mallory');
    // ふつうは起きない食い違い。D1 の絞り込みが外れたときの、DO の側の守りを確かめる
    await createDb(env.DB).update(rooms).set({ ownerId: 'mallory' });
    expect(await roomRows()).toEqual([{ id: roomId, ownerId: 'mallory' }]);

    expect(await listRoomsAs('mallory')).toEqual([]);
    expect(await roomRows()).toEqual([]);
  });

  it('終えた部屋は出さず、その行を D1 から消す。ほかの部屋の行は残す', async () => {
    const setId = await createSetAs('alice');
    const ended = await createRoomIdAs('alice', setId);
    const open = await createRoomIdAs('alice', setId);
    await endRoom(ended);

    const listed = await listRoomsAs('alice');

    expect(listed.map((room) => room.roomId)).toEqual([open]);
    expect(await roomRows()).toEqual([{ id: open, ownerId: 'alice' }]);
  });

  it('ほかのホストの終えた部屋の行は、消さない（S1）', async () => {
    const setId = await createSetAs('alice');
    const roomId = await createRoomIdAs('alice', setId);
    await endRoom(roomId);

    await listRoomsAs('mallory');

    expect(await roomRows()).toEqual([{ id: roomId, ownerId: 'alice' }]);
  });

  it('部屋の DO に尋ねられなかった行は、その回だけ省き、消さない', async () => {
    const setId = await createSetAs('alice');
    const open = await createRoomIdAs('alice', setId);
    // idFromString が投げる ID で、DO への呼び出しの失敗の代わりにする
    const broken = 'z'.repeat(64);
    await createDb(env.DB).insert(rooms).values({ id: broken, ownerId: 'alice' });

    const listed = await listRoomsAs('alice');

    expect(listed.map((room) => room.roomId)).toEqual([open]);
    expect((await roomRows()).map((row) => row.id)).toEqual([open, broken].sort());
  });

  it(`上限を設ける前に作った部屋が残っていても、新しい${MAX_ROOMS_PER_HOST}部屋までを尋ねる`, async () => {
    const setId = await createSetAs('alice');
    for (let i = 0; i < MAX_ROOMS_PER_HOST; i++) {
      await createRoomIdAs('alice', setId);
    }
    // 上限を超える行は API では作れないので、いちばん古い行として直に入れる
    const oldest = '0'.repeat(64);
    await createDb(env.DB)
      .insert(rooms)
      .values({ id: oldest, ownerId: 'alice', createdAt: new Date(0) });

    const listed = await listRoomsAs('alice');

    expect(listed).toHaveLength(MAX_ROOMS_PER_HOST);
    expect(listed.map((room) => room.roomId)).not.toContain(oldest);
    // 尋ねていない行は、消しもしない
    expect((await roomRows()).map((row) => row.id)).toContain(oldest);
  });

  it('ログインしていなければ 401 を返す（S1）', async () => {
    const response = await apiRequest('/rooms');

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  });
});

describe('ホストごとの部屋の数の上限（所見 A6）', () => {
  /** alice の部屋を count 個作り、作った順の部屋の ID を返す */
  async function fillAliceRooms(setId: string, count: number): Promise<string[]> {
    const roomIds: string[] = [];
    for (let i = 0; i < count; i++) {
      roomIds.push(await createRoomIdAs('alice', setId));
    }
    return roomIds;
  }

  it('上限まで部屋を持つホストの POST は 409 limit_reached を返し、部屋の DO も D1 の行も増やさない', async () => {
    const setId = await createSetAs('alice');
    await fillAliceRooms(setId, MAX_ROOMS_PER_HOST);
    const rowsBefore = await roomRows();
    const objectsBefore = await listDurableObjectIds(env.ROOM);

    const response = await createRoomAs('alice', { questionSetId: setId });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'limit_reached' } satisfies HttpError);
    expect(await roomRows()).toEqual(rowsBefore);
    expect(await listDurableObjectIds(env.ROOM)).toHaveLength(objectsBefore.length);
  });

  it('終えた部屋は数えない。一覧を開いていなくても、1つ終えればまた作れる', async () => {
    const setId = await createSetAs('alice');
    const [ended] = await fillAliceRooms(setId, MAX_ROOMS_PER_HOST);
    await endRoom(ended!);

    const created = await createRoomIdAs('alice', setId);

    const ids = (await roomRows()).map((row) => row.id);
    expect(ids).toHaveLength(MAX_ROOMS_PER_HOST);
    expect(ids).toContain(created);
    expect(ids).not.toContain(ended);
  });

  it('終えた部屋の行が残ったまま同時に作っても、開いている部屋が上限に届かなければ、どれも断らない', async () => {
    // 開いている18部屋と、終えた1部屋の行。どちらの要求も19行と数えて片づけずに進み、行を入れるときに初めて上限に当たる
    const setId = await createSetAs('alice');
    const [ended] = await fillAliceRooms(setId, MAX_ROOMS_PER_HOST - 1);
    await endRoom(ended!);

    const responses = await Promise.all(
      Array.from({ length: 2 }, () => createRoomAs('alice', { questionSetId: setId })),
    );

    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(await listRoomsAs('alice')).toHaveLength(MAX_ROOMS_PER_HOST);
  });

  it('上限を設ける前の、終えた部屋の古い行がいくつ残っていても、1つ終えればすぐに作れる', async () => {
    const setId = await createSetAs('alice');
    const [ended] = await fillAliceRooms(setId, MAX_ROOMS_PER_HOST);
    await endRoom(ended!);
    // 一覧が尋ねる新しい20行の外にある行。D1 が1つの文に渡せる値（100個）より多くする。
    // initialize していない部屋は、終えた部屋と同じく summary が null を返す
    const old = Array.from({ length: 110 }, () => ({
      id: env.ROOM.newUniqueId().toString(),
      ownerId: 'alice',
      createdAt: new Date(0),
    }));
    for (let i = 0; i < old.length; i += 20) {
      await createDb(env.DB)
        .insert(rooms)
        .values(old.slice(i, i + 20));
    }

    const created = await createRoomIdAs('alice', setId);

    const ids = (await roomRows()).map((row) => row.id);
    expect(ids).toHaveLength(MAX_ROOMS_PER_HOST);
    expect(ids).toContain(created);
  });

  it('上限の1つ手前で同時に5回作っても、1つだけ作れて上限を超えない。断った要求の部屋の DO には何も残さない', async () => {
    // どの要求も、部屋の DO を作る前の確かめでは「まだ1つ空いている」と数える
    const setId = await createSetAs('alice');
    await fillAliceRooms(setId, MAX_ROOMS_PER_HOST - 1);
    const before = new Set((await listDurableObjectIds(env.ROOM)).map(String));

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => createRoomAs('alice', { questionSetId: setId })),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await roomRows()).toHaveLength(MAX_ROOMS_PER_HOST);
    // 断った要求でも、確かめをすり抜けた分は DO ができている。中身（写した問題と正解）が残るのは、作れた1部屋だけ
    const made = (await listDurableObjectIds(env.ROOM)).map(String).filter((id) => !before.has(id));
    expect(made.length).toBeGreaterThan(1);
    const contents = await Promise.all(made.map(readRoom));
    expect(contents.filter(({ room, questions }) => room.length + questions.length > 0)).toHaveLength(1);
  });

  it('数えるのはホストごと。ほかのホストが上限でも、自分は作れる（S1）', async () => {
    await fillAliceRooms(await createSetAs('alice'), MAX_ROOMS_PER_HOST);
    const setId = await createSetAs('mallory');

    const response = await createRoomAs('mallory', { questionSetId: setId });

    expect(response.status).toBe(201);
  });
});

describe('作ったあとの問題セットの編集（F7・ADR 0002）', () => {
  it('元の問題セットを編集しても消しても、部屋の問題は変わらない。部屋は D1 を読みに行かない', async () => {
    const setId = await createSetAs('alice');
    const { roomId } = await (await createRoomAs('alice', { questionSetId: setId })).json<CreateRoomResponse>();
    const before = await readRoom(roomId);

    const edited = await apiRequestAs('alice', 'PUT', `/question-sets/${setId}`, {
      title: '新年会クイズ',
      questions: [{ text: '今年の目標は？', choices: ['健康', '貯金'], correctIndex: 1, limitMs: 30_000 }],
    } satisfies QuestionSetInput);
    expect(edited.status).toBe(204);
    expect(await readRoom(roomId)).toEqual(before);

    const deleted = await apiRequestAs('alice', 'DELETE', `/question-sets/${setId}`);
    expect(deleted.status).toBe(204);
    expect(await readRoom(roomId)).toEqual(before);
  });
});

describe('作れない要求', () => {
  it('ログインしていなければ 401 を返す（S1）', async () => {
    // 同じオリジンの画面からの要求にして、全体の守り（Origin の確認）ではなく requireHost で止まることを見る
    const response = await apiRequest('/rooms', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ questionSetId: SOME_ID }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unauthorized' });
  });

  it('他人のセットからは作れず、ないセットと同じ 404 を返す（S1・ADR 0002）', async () => {
    const aliceSetId = await createSetAs('alice');

    const others = await createRoomAs('mallory', { questionSetId: aliceSetId });
    const missing = await createRoomAs('mallory', { questionSetId: SOME_ID });

    expect(others.status).toBe(404);
    expect(await others.json()).toEqual({ error: 'not_found' });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not_found' });
  });

  it.each([
    ['questionSetId がない', {}],
    ['questionSetId が UUID でない', { questionSetId: 'not-a-uuid' }],
  ])('%s本文には 400 を返す', async (_, body) => {
    const response = await createRoomAs('alice', body);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request' });
  });

  it('別のオリジンからのフォームの形の要求は、ログイン Cookie が付いていても 403 を返す（ADR 0003）', async () => {
    const setId = await createSetAs('alice');
    const headers = await loginAs('alice');
    headers.set('content-type', 'text/plain');
    headers.set('origin', 'https://evil.example');
    headers.set('sec-fetch-site', 'cross-site');

    const response = await apiRequest('/rooms', {
      method: 'POST',
      headers,
      body: JSON.stringify({ questionSetId: setId }),
    });

    expect(response.status).toBe(403);
  });
});
