import { and, eq, lte, type SQL } from 'drizzle-orm';

import type { Db } from '@/db';
import { account, hostAllowlist } from '@/db/schema';

/** GitHub のユーザー ID が許可リストにあるか。まだ account の行がない、新しく登録するときに使う */
export async function isAllowedGithubUser(db: Db, githubUserId: string): Promise<boolean> {
  const row = await db
    .select({ githubUserId: hostAllowlist.githubUserId })
    .from(hostAllowlist)
    .where(eq(hostAllowlist.githubUserId, githubUserId))
    .get();
  return row !== undefined;
}

/** user の GitHub の account が許可リストにあるか。セッションを作るとき（ログインのたび）に使う */
export async function isAllowedUser(db: Db, userId: string): Promise<boolean> {
  return hasAllowlistRow(db, userId);
}

/** user が許可リストにあり、セッションがその行より後（同じ時刻を含む）に作られたか。ホストの要求のたびに使う */
export async function isAllowedSession(db: Db, userId: string, sessionCreatedAt: Date): Promise<boolean> {
  // 行があるかだけを見ると、行だけを外して足し直したとき、外す前のセッションがまた通る。
  // 足し直した行は created_at が新しくなるので、時刻も比べる。そのため、行の created_at は書き換えない
  return hasAllowlistRow(db, userId, lte(hostAllowlist.createdAt, sessionCreatedAt));
}

/** user が管理者の印のある許可リストの行にあるか。キャッシュしないので、印を外せば次の要求から false になる */
export async function isAdminUser(db: Db, userId: string): Promise<boolean> {
  return hasAllowlistRow(db, userId, eq(hostAllowlist.isAdmin, true));
}

/** user の GitHub の account が、condition にも合う許可リストの行にあるか */
async function hasAllowlistRow(db: Db, userId: string, condition?: SQL): Promise<boolean> {
  // providerId でも絞る。ほかのログイン方法を足したとき、その ID が偶然 GitHub の ID と同じでも通さない
  const row = await db
    .select({ userId: account.userId })
    .from(account)
    .innerJoin(hostAllowlist, eq(account.accountId, hostAllowlist.githubUserId))
    .where(and(eq(account.userId, userId), eq(account.providerId, 'github'), condition))
    .get();
  return row !== undefined;
}
