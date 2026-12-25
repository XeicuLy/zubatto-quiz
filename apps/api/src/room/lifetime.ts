import { CLOSE_CODES } from '@zubatto-quiz/protocol';

import { migrate } from './migrate';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 終わらせていない部屋を、作ってから自動で終わらせるまでの時間（要件 S5）。
 * 終わらない部屋の ID は、いつまでも使える参加の鍵（S3）になるので、寿命を設ける。
 * 前日や週末の前に部屋を作って URL を配っても、本番の最中に切れない長さにする
 */
export const ROOM_LIFETIME_MS = 3 * DAY_MS;

/**
 * 終わった部屋の名前・回答・問題を、終わってから消すまでの時間（要件 S5）。
 * ログや D1 の Time Travel が残る日数とそろえる
 */
export const ENDED_ROOM_RETENTION_MS = 7 * DAY_MS;

type RoomTimes = { created_at: number; ended_at: number | null };

/** 部屋の行がなければ（initialize の前と、片づけたあと）undefined */
const readRoomTimes = (sql: SqlStorage): RoomTimes | undefined =>
  sql.exec<RoomTimes>('SELECT created_at, ended_at FROM room').toArray()[0];

const expiresAt = (room: RoomTimes): number => room.created_at + ROOM_LIFETIME_MS;
const purgesAt = (endedAt: number): number => endedAt + ENDED_ROOM_RETENTION_MS;

/** 次に寿命で動く時刻。開いている部屋なら終わらせる時刻、終わった部屋なら片づける時刻。部屋がなければ null */
export function nextLifetimeDeadline(sql: SqlStorage): number | null {
  const room = readRoomTimes(sql);
  if (!room) {
    return null;
  }
  return room.ended_at === null ? expiresAt(room) : purgesAt(room.ended_at);
}

/** 終わらせていない部屋が、寿命を過ぎているか */
export function isRoomExpired(sql: SqlStorage, now: number): boolean {
  const room = readRoomTimes(sql);
  return room !== undefined && room.ended_at === null && expiresAt(room) <= now;
}

/** 終わった部屋が、片づける時刻を過ぎているか */
export function isPurgeDue(sql: SqlStorage, now: number): boolean {
  const endedAt = readRoomTimes(sql)?.ended_at ?? null;
  return endedAt !== null && purgesAt(endedAt) <= now;
}

/**
 * 部屋のデータをすべて消す。alarm の予定も消える（compatibility_date が 2026-02-24 以降。2026-12-25 に Cloudflare の文書で確認）。
 *
 * deleteAll は表ごと消すので、すぐに空の表を作り直す。メモリに残った DO に次の要求が来ても、initialize の前と同じ「ない部屋」として答えられる。
 * 間にほかの要求が入って表のない状態を見ないよう、blockConcurrencyWhile で包む。途中で失敗したら、DO が作り直されてコンストラクタの migrate が表を作る
 */
export async function purgeRoom(ctx: DurableObjectState): Promise<void> {
  // 終わった部屋でも、join か resume を送る前の接続は開いている。残すと、消えた部屋への join を受けてしまう
  for (const ws of ctx.getWebSockets()) {
    ws.close(CLOSE_CODES.room_not_found, 'room_not_found');
  }
  await ctx.blockConcurrencyWhile(async () => {
    await ctx.storage.deleteAll();
    migrate(ctx.storage);
  });
}
