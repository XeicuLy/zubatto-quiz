import { MAX_ROOMS_PER_HOST } from '@zubatto-quiz/protocol';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';

import type { Db } from '@/db';
import { rooms } from '@/db/schema';

/**
 * ホストの部屋の行を D1 で読み書きする層。D1 の rooms には、ここ以外から触らない。
 * 行が持つのは「この部屋の DO は、このホストのもの」だけ。部屋の状態は、部屋の DO の summary で尋ねる
 */
// 「ここ以外から触らない」の例外は、ホストを外す batch（hosts/repository.ts の removeHost）が、cascade で消える直前の行を読むことだけ。
// ownerId を必須にする理由は、question-sets/repository.ts と同じ
type Owner = { ownerId: string };

export type RoomRow = { id: string; createdAt: Date };

/**
 * 作った部屋の行を入れる。部屋の DO の initialize が済んだあとに呼ぶ。
 * 上限（MAX_ROOMS_PER_HOST）を超えるなら、入れずに false を返す。終えた部屋の行も、sweepEndedRooms で片づけるまでは数に入る
 */
export async function addRoom(db: Db, { ownerId, roomId }: Owner & { roomId: string }): Promise<boolean> {
  // 数えるのと入れるのを同じ batch にし、超えていればいま入れた行を消す。理由は createQuestionSet と同じ
  const [, removed] = await db.batch([
    db.insert(rooms).values({ id: roomId, ownerId }),
    db
      .delete(rooms)
      .where(
        and(
          eq(rooms.id, roomId),
          eq(rooms.ownerId, ownerId),
          // いま入れた行を数に含むので、比べるのは「より多い」
          gt(db.$count(rooms, eq(rooms.ownerId, ownerId)), MAX_ROOMS_PER_HOST),
        ),
      )
      .returning({ id: rooms.id }),
  ]);
  return removed.length === 0;
}

/**
 * 部屋の行が、もう上限まであるか。部屋の DO を作る前に確かめ、断る要求で DO を増やさないために使う。
 * 数えたあとに別の要求が入りうるので、上限を超えないことは addRoom が守る
 */
export async function isRoomLimitReached(db: Db, { ownerId }: Owner): Promise<boolean> {
  return (await db.$count(rooms, eq(rooms.ownerId, ownerId))) >= MAX_ROOMS_PER_HOST;
}

/** 自分の部屋の行を、作った新しい順にすべて返す。同じ時刻なら、あとから入れた行を先にする */
export async function listRoomRows(db: Db, { ownerId }: Owner): Promise<RoomRow[]> {
  return db
    .select({ id: rooms.id, createdAt: rooms.createdAt })
    .from(rooms)
    .where(eq(rooms.ownerId, ownerId))
    .orderBy(desc(rooms.createdAt), desc(sql`rowid`));
}

/** 部屋の DO が「無い・他人の・終えた」と答えた行を消す。他人の行は、ID が合っても消さない */
export async function deleteRooms(db: Db, { ownerId, roomIds }: Owner & { roomIds: readonly string[] }): Promise<void> {
  if (roomIds.length === 0) {
    return;
  }
  await db.delete(rooms).where(and(eq(rooms.ownerId, ownerId), inArray(rooms.id, [...roomIds])));
}
