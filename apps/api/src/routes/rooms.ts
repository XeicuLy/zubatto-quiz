import {
  createRoomRequestSchema,
  type CreateRoomResponse,
  type HttpError,
  type ListRoomsResponse,
} from '@zubatto-quiz/protocol';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';

import { requireHost, type HostEnv } from '@/auth/require-host';
import { createDb } from '@/db';
import { throttleHostWrites } from '@/http/throttle';
import { getQuestionSet } from '@/question-sets/repository';
import { listOpenRooms, sweepEndedRooms } from '@/rooms/open-rooms';
import { addRoom, isRoomLimitReached } from '@/rooms/repository';

import { jsonBody, notFound } from './common';

/** ホストが持てる部屋の数の上限に達している。部屋を終えればまた作れる（所見 A6） */
const limitReached = { error: 'limit_reached' } satisfies HttpError;

/**
 * 部屋を作る・自分の開いている部屋を並べる HTTP API（F1・ADR 0002・0018）。要求と応答の形は protocol の http/rooms.ts にある。
 *
 * 作るときは、問題セットの全体（正解を含む）を D1 から1回で読み、新しい部屋の DO へ initialize で写す。
 * このあと部屋は D1 を読まないので、元のセットを編集しても部屋の問題は変わらない（F7）。
 * csrf() と requireHost の順番は、問題セットの API（question-sets.ts）と同じ
 */
export const roomRoutes = new Hono<HostEnv>()
  .use(csrf(), requireHost, throttleHostWrites)
  /** 自分の開いている部屋を、作った新しい順に返す（ADR 0018） */
  .get('/', async (c) => {
    const rooms = await listOpenRooms({ db: createDb(c.env.DB), rooms: c.env.ROOM }, c.get('ownerId'));
    return c.json({ rooms } satisfies ListRoomsResponse);
  })
  .post('/', jsonBody(createRoomRequestSchema), async (c) => {
    const ownerId = c.get('ownerId');
    const db = createDb(c.env.DB);
    // 他人のセットとないセットは、どちらも undefined になる（S1）
    const set = await getQuestionSet(db, { ownerId, setId: c.req.valid('json').questionSetId });
    if (!set) {
      return c.json(notFound, 404);
    }
    if (await isRoomLimitReached(db, { ownerId })) {
      // 終えた部屋の行は、一覧を開くまで残っている。片づけて、開いている部屋だけで数え直す。
      // DO の要求を部屋の数だけ使うので、上限のときだけにする
      await sweepEndedRooms({ db, rooms: c.env.ROOM }, ownerId);
      if (await isRoomLimitReached(db, { ownerId })) {
        return c.json(limitReached, 409);
      }
    }

    // newUniqueId は乱数から作るので、ID から部屋を推測できない（S3）。名前から決まる idFromName は使わない
    const id = c.env.ROOM.newUniqueId();
    const room = c.env.ROOM.get(id);
    await room.initialize({ ownerId, title: set.title, questions: set.questions });

    // 64桁の16進。WebSocket の入口では idFromString でこの部屋の DO に戻す
    const roomId = id.toString();
    // 一覧から戻れるよう、持ち主の行を入れる（ADR 0018）。initialize のあとにするので、失敗しても誰も ID を知らない部屋が残るだけ
    if (!(await addRoom(db, { ownerId, roomId }))) {
      // 上の確かめのあとに、同じホストの別の要求が入った。ここでも終えた部屋の行を片づけてから、もう一度だけ入れる
      await sweepEndedRooms({ db, rooms: c.env.ROOM }, ownerId);
      if (!(await addRoom(db, { ownerId, roomId }))) {
        // できた部屋は誰も ID を知らないので、その場で中身を消す
        await room.discard(ownerId);
        return c.json(limitReached, 409);
      }
    }

    // 画面の Worker のオリジンは BETTER_AUTH_URL に入っている（ADR 0006）。/r/:roomId は回答者の画面の経路
    const joinUrl = new URL(`/r/${roomId}`, c.env.BETTER_AUTH_URL).href;
    return c.json({ roomId, joinUrl } satisfies CreateRoomResponse, 201);
  });
