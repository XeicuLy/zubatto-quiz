import { CLOSE_CODES, MAX_PARTICIPANTS, type CloseReason, type Join } from '@zubatto-quiz/protocol';

import { getAttachment, setAttachment } from '@/room/attachment';
import { normalizeName } from '@/room/normalize-name';
import { currentAnswerProgress, resendCurrentPhase } from '@/room/resend';
import { broadcast, send, sendToHosts } from '@/room/send';
import { readParticipants, readRoomSnapshot } from '@/room/snapshot';
import { hashToken } from '@/room/token-hash';

type InsertResult =
  | { ok: true; participantId: string }
  | { ok: false; reason: Extract<CloseReason, 'room_ended' | 'room_full' | 'name_taken'> };

/**
 * 未確認の接続から来た join を受ける（F2・ADR 0004）。name と token は decodeClientMessage が確かめたもの。
 * token が32バイトでなければ、decode の時点で invalid_message になり、ここへは来ない。
 *
 * await は秘密のハッシュを求める1回だけで、そのあとの確認から挿入までは同期で行う。await のあとには、接続が開いていて未確認のままかを確かめ直す。
 * DO は1つのスレッドで動くので、同時に来た2件の join が、両方とも49名を見て50名を超えることがない
 */
export async function handleJoin(ctx: DurableObjectState, ws: WebSocket, { name, token }: Join): Promise<void> {
  // 見えない文字だけの名前は、画面では空に見える。protocol の検査も同じ文字の集合（removeInvisibleCharacters）を除いて断るが、
  // 空の normalized_name を一意制約に入れないよう、ここでも仕様に合わない名前として断る
  const normalizedName = normalizeName(name);
  if (normalizedName === '') {
    send(ws, { type: 'error', code: 'invalid_message' });
    return;
  }

  const tokenHash = await hashToken(token);

  // hashToken はストレージの操作ではないので、await のあいだに alarm や新しい接続の受け付けが割り込み、
  // 時間切れでこの接続を閉じることがある。閉じた接続を登録すると、つながっていない参加者が枠と名前を使い続けるので、何もせずに終える
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  // await のあいだに、同じ接続から送られた別の join が通っているかもしれない。1本の接続で2人を登録しない
  if (getAttachment(ws) !== null) {
    send(ws, { type: 'error', code: 'invalid_state' });
    return;
  }

  const { sql } = ctx.storage;
  const result = ctx.storage.transactionSync((): InsertResult => {
    const { ended_at } = sql.exec<{ ended_at: number | null }>('SELECT ended_at FROM room').one();
    if (ended_at !== null) {
      return { ok: false, reason: 'room_ended' };
    }
    // 満員のときは名前を変えても入れないので、かぶりより先に確かめる
    const { count } = sql.exec<{ count: number }>('SELECT count(*) AS count FROM participants').one();
    if (count >= MAX_PARTICIPANTS) {
      return { ok: false, reason: 'room_full' };
    }
    const taken = sql.exec('SELECT 1 FROM participants WHERE normalized_name = ?', normalizedName).toArray();
    if (taken.length > 0) {
      return { ok: false, reason: 'name_taken' };
    }

    const participantId = crypto.randomUUID();
    sql.exec(
      'INSERT INTO participants (participant_id, name, normalized_name, token_hash, joined_at) VALUES (?, ?, ?, ?, ?)',
      participantId,
      name,
      normalizedName,
      tokenHash,
      Date.now(),
    );
    return { ok: true, participantId };
  });

  if (!result.ok) {
    ws.close(CLOSE_CODES[result.reason], result.reason);
    return;
  }

  // ここで初めて確認済みになる。休止のあとも attachment は残る
  setAttachment(ws, { role: 'player', participantId: result.participantId });
  // 秘密は端末が持っているので返さない
  send(ws, { type: 'joined', participantId: result.participantId, room: readRoomSnapshot(sql) });
  broadcast(ctx, { type: 'participants', participants: readParticipants(sql) });
  // 受付中に入った人も、今の問題の回答者の数に入る。分母が増えたことをホストへ知らせる
  const progress = currentAnswerProgress(sql);
  if (progress !== null) {
    sendToHosts(ctx, progress);
  }
  // 出題のあとに入った人も、今の画面から始められるようにする
  resendCurrentPhase(ctx, ws, Date.now());
}
