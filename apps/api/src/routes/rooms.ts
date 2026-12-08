import {
  createRoomRequestSchema,
  type CreateRoomResponse,
  type ListRoomsResponse,
  type OpenRoom,
} from '@zubatto-quiz/protocol';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';

import { requireHost, type HostEnv } from '@/auth/require-host';
import { createDb } from '@/db';
import { throttleHostWrites } from '@/http/throttle';
import { getQuestionSet } from '@/question-sets/repository';
import { addRoom, deleteRooms, listRoomRows } from '@/rooms/repository';

import { jsonBody, notFound } from './common';

/**
 * 部屋を作る・自分の開いている部屋を並べる HTTP API（F1・ADR 0002・0018）。要求と応答の形は protocol の http/rooms.ts にある。
 *
 * 作るときは、問題セットの全体（正解を含む）を D1 から1回で読み、新しい部屋の DO へ initialize で写す。
 * このあと部屋は D1 を読まないので、元のセットを編集しても部屋の問題は変わらない（F7）。
 * csrf() と requireHost の順番は、問題セットの API（question-sets.ts）と同じ
 */
export const roomRoutes = new Hono<HostEnv>()
  .use(csrf(), requireHost, throttleHostWrites)
  /**
   * 自分の開いている部屋を、作った新しい順に返す（ADR 0018）。部屋の状態は D1 に写していないので、行ごとに部屋の DO の summary で尋ねる。
   * DO が null を返した行（無い・他人の・終えた部屋）は、ここで D1 から消す。何度流しても同じ結果になる。
   * DO に尋ねられなかった行は、その回だけ省いて消さない。次に開いたときに、また尋ねる
   */
  .get('/', async (c) => {
    const ownerId = c.get('ownerId');
    const db = createDb(c.env.DB);
    const rows = await listRoomRows(db, { ownerId });

    // async の中で呼ぶので、idFromString が投げても、その行だけの失敗（rejected）になる
    const answers = await Promise.allSettled(
      rows.map(async (row) => ({
        row,
        summary: await c.env.ROOM.get(c.env.ROOM.idFromString(row.id)).summary(ownerId),
      })),
    );

    const open: OpenRoom[] = [];
    const gone: string[] = [];
    for (const answer of answers) {
      if (answer.status === 'rejected') {
        continue;
      }
      const { row, summary } = answer.value;
      if (summary === null) {
        gone.push(row.id);
      } else {
        open.push({ roomId: row.id, ...summary, createdAt: row.createdAt.toISOString() });
      }
    }
    await deleteRooms(db, { ownerId, roomIds: gone });

    return c.json({ rooms: open } satisfies ListRoomsResponse);
  })
  .post('/', jsonBody(createRoomRequestSchema), async (c) => {
    const ownerId = c.get('ownerId');
    const db = createDb(c.env.DB);
    // 他人のセットとないセットは、どちらも undefined になる（S1）
    const set = await getQuestionSet(db, { ownerId, setId: c.req.valid('json').questionSetId });
    if (!set) {
      return c.json(notFound, 404);
    }

    // newUniqueId は乱数から作るので、ID から部屋を推測できない（S3）。名前から決まる idFromName は使わない
    const id = c.env.ROOM.newUniqueId();
    await c.env.ROOM.get(id).initialize({ ownerId, title: set.title, questions: set.questions });

    // 64桁の16進。WebSocket の入口では idFromString でこの部屋の DO に戻す
    const roomId = id.toString();
    // 一覧から戻れるよう、持ち主の行を入れる（ADR 0018）。initialize のあとにするので、失敗しても誰も ID を知らない部屋が残るだけ
    await addRoom(db, { ownerId, roomId });

    // 画面の Worker のオリジンは BETTER_AUTH_URL に入っている（ADR 0006）。/r/:roomId は回答者の画面の経路
    const joinUrl = new URL(`/r/${roomId}`, c.env.BETTER_AUTH_URL).href;
    return c.json({ roomId, joinUrl } satisfies CreateRoomResponse, 201);
  });
