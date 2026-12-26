import { MAX_ROOMS_PER_HOST } from '@zubatto-quiz/protocol';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';

import type { Db } from '@/db';
import { rooms } from '@/db/schema';

/**
 * ホストの部屋の行を D1 で読み書きする層（ADR 0018）。D1 の rooms には、ここ以外から触らない。
 * 例外は、ホストを外す batch（hosts/repository.ts の removeHost）が、cascade で消える直前の行を読むことだけ。
 * 問題セットの層（question-sets/repository.ts）と同じく、S1 はクエリごとに owner_id で絞って守るので、どの関数も ownerId を必須にする。
 * 行が持つのは「この部屋の DO は、このホストのもの」だけで、部屋の状態は部屋の DO の summary で尋ねる
 */
type Owner = { ownerId: string };

export type RoomRow = { id: string; createdAt: Date };

/**
 * 作った部屋の行を入れる。部屋の DO の initialize が済んだあとに呼ぶ（済む前の ID を一覧が尋ねると、空の DO ができる）。
 * ホストの部屋の行が MAX_ROOMS_PER_HOST を超えるなら、入れずに false を返す（所見 A6）。
 *
 * 形は問題セットの createQuestionSet と同じ。同じ batch の最後の文で数え、超えていればいま入れた行を消す。
 * D1 は batch を順に1つずつ1つのトランザクションで流すので、同時に作っても、数えるのと入れるのの間に別の要求は入らない。
 * 断ったかどうかは、消した行が返ったかだけで決める
 */
export async function addRoom(db: Db, { ownerId, roomId }: Owner & { roomId: string }): Promise<boolean> {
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
 * 終えた部屋の行も、片づけるまでは数に入る。数えたあとに別の要求が入りうるので、上限を超えないことは addRoom が守る
 */
export async function isRoomLimitReached(db: Db, { ownerId }: Owner): Promise<boolean> {
  return (await db.$count(rooms, eq(rooms.ownerId, ownerId))) >= MAX_ROOMS_PER_HOST;
}

/**
 * 自分の部屋の行を、作った新しい順に MAX_ROOMS_PER_HOST 行まで返す。同じ時刻なら、あとから入れた行を先にする。
 * 行ごとに部屋の DO の要求を1回使うので、上限を設ける前に作った行が多く残っていても、ここで止める（ADR 0017・0018）
 */
export async function listRoomRows(db: Db, { ownerId }: Owner): Promise<RoomRow[]> {
  return db
    .select({ id: rooms.id, createdAt: rooms.createdAt })
    .from(rooms)
    .where(eq(rooms.ownerId, ownerId))
    .orderBy(desc(rooms.createdAt), desc(sql`rowid`))
    .limit(MAX_ROOMS_PER_HOST);
}

/** 部屋の DO が「無い・他人の・終えた」と答えた行を消す。他人の行は、ID が合っても消さない */
export async function deleteRooms(db: Db, { ownerId, roomIds }: Owner & { roomIds: readonly string[] }): Promise<void> {
  if (roomIds.length === 0) {
    return;
  }
  await db.delete(rooms).where(and(eq(rooms.ownerId, ownerId), inArray(rooms.id, [...roomIds])));
}
