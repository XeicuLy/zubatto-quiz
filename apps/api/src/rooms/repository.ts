import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import type { Db } from '@/db';
import { rooms } from '@/db/schema';

/**
 * ホストの部屋の行を D1 で読み書きする層（ADR 0018）。D1 の rooms には、ここ以外から触らない。
 * 例外は、ホストを外す batch（hosts/repository.ts の removeHost）が、cascade で消える直前の行を読むことだけ。
 * 問題セットの層（question-sets/repository.ts）と同じく、S1 はクエリごとに owner_id で絞って守るので、どの関数も ownerId を必須にする。
 * 行が持つのは「この部屋の DO は、このホストのもの」だけで、部屋の状態は部屋の DO の summary で尋ねる
 */
type Owner = { ownerId: string };

/**
 * 一覧で部屋の DO に尋ねる行の数の上限。行ごとに DO の要求を1回使うので、一覧を開くたびの重さをここで抑える（ADR 0017・0018）。
 * ホストごとの部屋数の上限（#361）は、この数以下にする
 */
export const MAX_LISTED_ROOMS = 20;

export type RoomRow = { id: string; createdAt: Date };

/** 作った部屋の行を入れる。部屋の DO の initialize が済んだあとに呼ぶ（済む前の ID を一覧が尋ねると、空の DO ができる） */
export async function addRoom(db: Db, { ownerId, roomId }: Owner & { roomId: string }): Promise<void> {
  await db.insert(rooms).values({ id: roomId, ownerId });
}

/** 自分の部屋の行を、作った新しい順に MAX_LISTED_ROOMS 行まで返す。同じ時刻なら、あとから入れた行を先にする */
export async function listRoomRows(db: Db, { ownerId }: Owner): Promise<RoomRow[]> {
  return db
    .select({ id: rooms.id, createdAt: rooms.createdAt })
    .from(rooms)
    .where(eq(rooms.ownerId, ownerId))
    .orderBy(desc(rooms.createdAt), desc(sql`rowid`))
    .limit(MAX_LISTED_ROOMS);
}

/** 部屋の DO が「無い・他人の・終えた」と答えた行を消す。他人の行は、ID が合っても消さない */
export async function deleteRooms(db: Db, { ownerId, roomIds }: Owner & { roomIds: readonly string[] }): Promise<void> {
  if (roomIds.length === 0) {
    return;
  }
  await db.delete(rooms).where(and(eq(rooms.ownerId, ownerId), inArray(rooms.id, [...roomIds])));
}
