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

/** 未確認の接続から来た join を受ける。通れば回答者として登録し、通らなければ理由の code で閉じる */
export async function handleJoin(ctx: DurableObjectState, ws: WebSocket, { name, token }: Join): Promise<void> {
  // 見えない文字だけの名前は protocol の検査が断るが、空の名前を保存しないよう、ここでも断る
  const normalizedName = normalizeName(name);
  if (normalizedName === '') {
    send(ws, { type: 'error', code: 'invalid_message' });
    return;
  }

  const tokenHash = await hashToken(token);

  // ここから行の追加までに await を挟まない。挟むと、閉じた接続や、同じ接続の2回目の join が通ってしまう。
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
  // 部屋の寿命は確かめ直さない。期限の前に届いたメッセージなので受けてよく、直後の alarm か次のメッセージで部屋が終わり、この接続も閉じる

  const { sql } = ctx.storage;
  // 確認と追加を1つのトランザクションにする。同時に来た2件が、どちらも49名を見て50名を超えることがない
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
  // 受付中に入った人も、今の問題の回答者の数に入る。知らせないと、まだ答えていない人がいるのに、進行画面が「全員が回答しました」と出す
  const progress = currentAnswerProgress(sql);
  if (progress !== null) {
    sendToHosts(ctx, progress);
  }
  // 出題のあとに入った人も、今の画面から始められるようにする
  resendCurrentPhase(ctx, ws, Date.now());
}
