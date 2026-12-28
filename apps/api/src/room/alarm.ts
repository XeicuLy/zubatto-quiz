import { nextLifetimeDeadline } from './lifetime';
import { nextPendingDeadline } from './pending-timeout';

/** 受付中の問題の締切。受付中でなければ null */
export const readAnsweringDeadline = (sql: SqlStorage): number | null =>
  sql.exec<{ deadline_at: number | null }>('SELECT deadline_at FROM room').toArray()[0]?.deadline_at ?? null;

/** 次に alarm で起きる時刻を、今の状態から計算し直して予定する。締切や期限が変わる処理のあとに呼ぶ */
// DO の alarm は1つしかなく、setAlarm は前の予定を上書きする。だから、すべての期限の中で一番早いものを毎回選び直す。
// 新しい期限を足すときも、ここに加える。別の場所で setAlarm を呼ぶと、ほかの予定を消してしまう
export function scheduleAlarm(ctx: DurableObjectState): void {
  const { sql } = ctx.storage;
  const times = [nextPendingDeadline(ctx), readAnsweringDeadline(sql), nextLifetimeDeadline(sql)].filter(
    (time) => time !== null,
  );
  // await しない。呼ぶ側（fetch と進行操作）を同期のままにするためで、書き込みが終わるまで応答は端末に届かない
  void (times.length === 0 ? ctx.storage.deleteAlarm() : ctx.storage.setAlarm(Math.min(...times)));
}
