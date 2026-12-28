import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';

import type { Db } from '@/db';
import { account, hostAllowlist, rooms, user } from '@/db/schema';

/** 許可リストの1行。応答では createdAt を ISO の文字列にする */
export interface HostRow {
  githubUserId: string;
  note: string | null;
  isAdmin: boolean;
  createdAt: Date;
}

const hostColumns = {
  githubUserId: hostAllowlist.githubUserId,
  note: hostAllowlist.note,
  isAdmin: hostAllowlist.isAdmin,
  createdAt: hostAllowlist.createdAt,
};

/** 一覧の1行。読んだホスト自身の行かを添える */
export interface HostListRow extends HostRow {
  isYou: boolean;
}

/** 許可リストを、足した順（古い順）に返す。ownerId は読んだホストの user の ID で、その人の行だけ isYou が true になる */
export const listHosts = (db: Db, ownerId: string): Promise<HostListRow[]> =>
  db
    .select({ ...hostColumns, isYou: isNotNull(account.userId).mapWith(Boolean) })
    .from(hostAllowlist)
    // 結べた行が自分の行。providerId でも絞るのは、isAdminUser と同じ理由
    .leftJoin(
      account,
      and(
        eq(account.accountId, hostAllowlist.githubUserId),
        eq(account.providerId, 'github'),
        eq(account.userId, ownerId),
      ),
    )
    // 同じミリ秒に足した行の順が揺れないよう、ID でも並べる
    .orderBy(asc(hostAllowlist.createdAt), asc(hostAllowlist.githubUserId));

/** 管理者でない行として許可リストに足し、足した行を返す。すでにある ID なら、何も変えずに undefined を返す */
export async function addHost(db: Db, { githubUserId, note }: { githubUserId: string; note: string }) {
  const [row] = await db
    .insert(hostAllowlist)
    .values({ githubUserId, note })
    .onConflictDoNothing()
    .returning(hostColumns);
  return row;
}

/** 外したホストの部屋。D1 の行はもう無いので、部屋の DO を呼ぶのに要る値をここで持ち出す */
export type RemovedRoom = { id: string; ownerId: string };

export type RemoveHostResult = { kind: 'removed'; rooms: RemovedRoom[] } | { kind: 'admin' } | { kind: 'notFound' };

/**
 * ホストを許可リストから外し、その人の user と、持っていた問題セット・部屋の行も消す。元に戻せない。
 * 管理者は外さない。外せたら部屋の行を返すので、呼ぶ側が、開いたままのホストの接続を部屋の DO に閉じさせる
 */
export async function removeHost(db: Db, githubUserId: string): Promise<RemoveHostResult> {
  // 先に確かめずに、「管理者でない」を条件にして消す。確かめてから消すまでの間に管理者の印が付いても、消さないため
  const removable = and(eq(hostAllowlist.githubUserId, githubUserId), eq(hostAllowlist.isAdmin, false));
  // user の ID は Better Auth のものなので、GitHub の ID から account を引く
  const removableUserIds = db
    .select({ userId: account.userId })
    .from(account)
    .innerJoin(hostAllowlist, eq(account.accountId, hostAllowlist.githubUserId))
    .where(and(eq(account.providerId, 'github'), removable));
  const [removedRooms, , removed] = await db.batch([
    // 部屋の行は、次の文の cascade で消える前に読む。batch の外で先に読むと、そのあとに作られた部屋を見落とす
    db
      .select({ id: rooms.id, ownerId: rooms.ownerId })
      .from(rooms)
      .where(inArray(rooms.ownerId, removableUserIds))
      .orderBy(desc(rooms.createdAt)),
    // 外部キーの cascade で、account・session・問題セット・部屋の行も消える。
    // 許可リストの行を見て user を選ぶので、その行を消す文より先に置く。一度もログインしていない人には user が無く、次の文だけが効く
    db.delete(user).where(inArray(user.id, removableUserIds)),
    db.delete(hostAllowlist).where(removable).returning({ githubUserId: hostAllowlist.githubUserId }),
  ]);
  if (removed.length > 0) {
    return { kind: 'removed', rooms: removedRooms };
  }
  // 消えなかったときだけ、理由を読む
  const row = await db
    .select({ isAdmin: hostAllowlist.isAdmin })
    .from(hostAllowlist)
    .where(eq(hostAllowlist.githubUserId, githubUserId))
    .get();
  return { kind: row?.isAdmin ? 'admin' : 'notFound' };
}
