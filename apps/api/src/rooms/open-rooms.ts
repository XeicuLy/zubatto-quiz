import { MAX_ROOMS_PER_HOST, type OpenRoom } from '@zubatto-quiz/protocol';

import type { Db } from '@/db';

import { deleteRooms, listRoomRows, type RoomRow } from './repository';

type RoomSources = { db: Db; rooms: Env['ROOM'] };

/** ownerId の開いている部屋を、作った新しい順に MAX_ROOMS_PER_HOST 部屋まで返す（ADR 0018）。終えた部屋の行は、ここで片づける */
export async function listOpenRooms(sources: RoomSources, ownerId: string): Promise<OpenRoom[]> {
  // 行ごとに部屋の DO の要求を1回使うので、上限を設ける前に作った行が多く残っていても、一覧はここで止める（ADR 0017）
  const rows = await listRoomRows(sources.db, { ownerId });
  return askRooms(sources, ownerId, rows.slice(0, MAX_ROOMS_PER_HOST));
}

/**
 * ownerId の終えた部屋の行を、すべて片づける。部屋数の上限で断る前に呼び、開いている部屋だけを数えられるようにする（所見 A6）。
 * 一覧と違って古い行も見る。上限を設ける前に作った行が残っていると、一覧の範囲だけでは、空きがあるのに断ってしまう。
 * D1 が1つの文に渡せる値の数（100個）に収まるよう、分けて片づける
 */
export async function sweepEndedRooms(sources: RoomSources, ownerId: string): Promise<void> {
  const rows = await listRoomRows(sources.db, { ownerId });
  for (let i = 0; i < rows.length; i += MAX_ROOMS_PER_HOST) {
    await askRooms(sources, ownerId, rows.slice(i, i + MAX_ROOMS_PER_HOST));
  }
}

/**
 * 部屋の状態は D1 に写していないので、行ごとに部屋の DO の summary で尋ね、開いている部屋を行の順に返す（ADR 0018）。
 * DO が null を返した行（無い・他人の・終えた部屋）は、ここで D1 から消す。何度流しても同じ結果になる。
 * DO に尋ねられなかった行は、その回だけ省いて消さない。次に呼ばれたときに、また尋ねる
 */
async function askRooms({ db, rooms }: RoomSources, ownerId: string, rows: readonly RoomRow[]): Promise<OpenRoom[]> {
  // async の中で呼ぶので、idFromString が投げても、その行だけの失敗（rejected）になる
  const answers = await Promise.allSettled(
    rows.map(async (row) => ({ row, summary: await rooms.get(rooms.idFromString(row.id)).summary(ownerId) })),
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
  return open;
}
