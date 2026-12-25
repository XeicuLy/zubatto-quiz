import { nextLifetimeDeadline } from './lifetime';
import { nextPendingDeadline } from './pending-timeout';

/** 受付中の問題の締切（F9）。受付中でなければ null */
export const readAnsweringDeadline = (sql: SqlStorage): number | null =>
  sql.exec<{ deadline_at: number | null }>('SELECT deadline_at FROM room').toArray()[0]?.deadline_at ?? null;

/**
 * 次に alarm で起きる時刻を、今の状態から計算し直して予定する（ADR 0004）。
 * 時刻は、回答の締切、一番早く閉じる未確認の接続の時刻、部屋の寿命（終わらせる時刻か、片づける時刻）のうち、一番早いもの。
 * DO の alarm は1つしかなく、setAlarm は前の予定を上書きする。getAlarm() で読んだ予定に頼らず、毎回計算し直すので、
 * ほかの予定を消さずに済む。呼ぶのは、部屋を作ったとき、未確認の接続を受け付けたとき、受付を始めたとき、部屋を終えたとき、
 * alarm の処理の最後と、予定のない部屋の DO が起きたとき。
 *
 * setAlarm は await しない。fetch と進行操作を同期のままにするためで、書き込みが終わるまで応答は端末に届かない（出力ゲート）
 */
export function scheduleAlarm(ctx: DurableObjectState): void {
  const { sql } = ctx.storage;
  const times = [nextPendingDeadline(ctx), readAnsweringDeadline(sql), nextLifetimeDeadline(sql)].filter(
    (time) => time !== null,
  );
  void (times.length === 0 ? ctx.storage.deleteAlarm() : ctx.storage.setAlarm(Math.min(...times)));
}
