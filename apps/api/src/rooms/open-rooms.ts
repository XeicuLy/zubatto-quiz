import type { OpenRoom } from '@zubatto-quiz/protocol';

import type { Db } from '@/db';

import { deleteRooms, listRoomRows } from './repository';

/**
 * ownerId の開いている部屋を、作った新しい順に返す（ADR 0018）。部屋の状態は D1 に写していないので、行ごとに部屋の DO の summary で尋ねる。
 * DO が null を返した行（無い・他人の・終えた部屋）は、ここで D1 から消す。何度流しても同じ結果になる。
 * DO に尋ねられなかった行は、その回だけ省いて消さない。次に呼ばれたときに、また尋ねる
 */
export async function listOpenRooms(
  { db, rooms }: { db: Db; rooms: Env['ROOM'] },
  ownerId: string,
): Promise<OpenRoom[]> {
  const rows = await listRoomRows(db, { ownerId });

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
