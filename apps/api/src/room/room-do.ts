import {
  CLOSE_CODES,
  decodeClientMessage,
  isHostCommand,
  isTextFrameWithinLimit,
  type OpenRoom,
} from '@zubatto-quiz/protocol';
import { DurableObject } from 'cloudflare:workers';

import type { StoredQuestion } from '@/question-sets/repository';

import { scheduleAlarm } from './alarm';
import { getAttachment } from './attachment';
import { acceptConnection, readRoomEntry, refuseConnection } from './connections';
import { handleAnswer } from './handlers/answer';
import { closeAnsweringIfDue, endRoomIfExpired, handleHostCommand } from './handlers/host-commands';
import { handleJoin } from './handlers/join';
import { handleResume } from './handlers/resume';
import { isPurgeDue, isRoomExpired, nextLifetimeDeadline, purgeRoom } from './lifetime';
import { migrate } from './migrate';
import { closeExpiredPending } from './pending-timeout';
import { resendCurrentPhase } from './resend';
import { send } from './send';
import { readParticipants, readRoomSnapshot } from './snapshot';
import { ViolationCounter } from './violations';

/** initialize に渡す値。部屋の作成で D1 から1回だけ読んだ、問題セットの全体（正解を含む）と持ち主 */
export type RoomInit = { ownerId: string; title: string; questions: readonly StoredQuestion[] };

/** summary が返す、一覧の1行のうち部屋の DO が知っている部分。部屋の ID と作った時刻は D1 の行にある */
export type RoomSummary = Pick<OpenRoom, 'room' | 'participantCount'>;

/**
 * 持ち主がホストから外されたあと、ホスト用の接続を断り続ける時間。requireHost を通った直後の接続が届くまでの時間より、十分に長くする。
 * 過ぎたら断らない。D1 を Time Travel で戻したホストが、回答者の出入りで休止しない部屋にも戻れるようにするため
 */
export const REFUSE_REMOVED_HOST_MS = 60_000;

/**
 * 1部屋につき1つ作る Durable Object。部屋の状態・得点・回答の唯一の正本になる（ADR 0001）。
 * 表は schema.ts、接続ごとの情報は attachment.ts にある。
 *
 * WebSocket は Hibernation API で受ける。受け付けと本数の上限は connections.ts、メッセージごとの処理は handlers/ にある。
 */
export class RoomDurableObject extends DurableObject<Env> {
  /** 接続ごとの違反の数（ADR 0017）。メモリにだけ持つので、休止から起きると空に戻る */
  readonly violations = new ViolationCounter();

  /**
   * ホスト用の接続を断る期限（ミリ秒の時刻）。requireHost を通った直後の接続が、外す処理とすれ違って closeHostConnections のあとに届いても断る。
   * すれ違いはふつう一瞬で、DO が休止するのは10秒なにも届かないときなので、メモリにだけ持つ。
   * 期限のあとの接続は、requireHost が D1 を見て断る
   */
  #refuseHostUntil = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 休止から起きたときも、ここを通ってから WebSocket のハンドラが呼ばれる。
    // マイグレーションが終わるまで、ほかの要求を受けない。失敗すれば DO が作り直され、次の要求でやり直す
    void ctx.blockConcurrencyWhile(async () => {
      migrate(ctx.storage);
      // 部屋があるのに予定がないのは、寿命の仕組み（S5）より前に作った部屋か、alarm が失敗し続けて再試行が尽きた部屋。
      // ここで予定し直す。alarm で起きたときも予定は空に見えるが、続く alarm() が最後に予定し直すので、重なっても結果は変わらない
      if (nextLifetimeDeadline(ctx.storage.sql) !== null && (await ctx.storage.getAlarm()) === null) {
        scheduleAlarm(ctx);
      }
    });
  }

  /**
   * 部屋を作るときに1回だけ呼ぶ RPC（ADR 0002）。持ち主と問題セットの写しを、1つのトランザクションで書く。
   *
   * ここで書いた問題が、この部屋の正本になる。このあとは D1 を読まないので、元の問題セットを編集しても部屋は変わらない（F7）。
   * 途中で失敗したら何も残らない。2回目の呼び出しは断り、1回目の持ち主と問題を書き換えさせない
   */
  initialize({ ownerId, title, questions }: RoomInit): void {
    const { sql } = this.ctx.storage;
    // 中で例外が出れば、それまでに書いた行もまとめて取り消される
    this.ctx.storage.transactionSync(() => {
      // 1. room の表にもう行があれば、2回目の初期化なので断る
      const { count } = sql.exec<{ count: number }>('SELECT count(*) AS count FROM room').one();
      if (count > 0) {
        throw new Error('部屋はもう作られている');
      }

      // 2. 部屋の1行を書く。current_position と ended_at は NULL のまま
      sql.exec(
        'INSERT INTO room (id, owner_id, title, phase, created_at) VALUES (1, ?, ?, ?, ?)',
        ownerId,
        title,
        'lobby',
        Date.now(),
      );

      // 3. 問題を1問ずつ書く。entries() は [添字, 要素] を返すので、添字を position にする
      for (const [position, question] of questions.entries()) {
        sql.exec(
          'INSERT INTO questions (id, position, text, choices, correct_index, limit_ms, choice_comments) VALUES (?, ?, ?, ?, ?, ?, ?)',
          question.id,
          position,
          question.text,
          JSON.stringify(question.choices),
          question.correctIndex,
          question.limitMs,
          // コメントのない問題は、getQuestionSet が欄を省く。D1 と同じく NULL にする
          question.choiceComments === undefined ? null : JSON.stringify(question.choiceComments),
        );
      }
    });
    // 終わらせないまま寿命を過ぎたら終わるよう、予定する（S5）
    scheduleAlarm(this.ctx);
  }

  /**
   * initialize のあとで、部屋数の上限により断ると分かったときに呼ぶ RPC（所見 A6）。寿命（S5）を待たずに、写した問題と正解を消す。
   * D1 に行が無く、誰も ID を知らない部屋にだけ使う。呼び間違えても他人の部屋を消さないよう、ここでも持ち主を確かめる（S1）
   */
  async discard(ownerId: string): Promise<void> {
    const room = this.ctx.storage.sql.exec<{ owner_id: string }>('SELECT owner_id FROM room').toArray()[0];
    if (room?.owner_id === ownerId) {
      await purgeRoom(this.ctx);
    }
  }

  /**
   * ホストの部屋の一覧（GET /api/rooms）が、行ごとに呼ぶ RPC（ADR 0018）。部屋の状態は D1 に写さず、ここで尋ねる。
   *
   * Worker は D1 を owner_id で絞ってから呼ぶが、ここでも持ち主を確かめる（S1 の二重の守り）。
   * 部屋が無い・持ち主が違う・終えた部屋は、どれも同じ null にする。Worker は null の行を D1 から消す。
   * 読むだけで書かないので、一覧を何度開いても部屋は変わらない
   */
  summary(ownerId: string): RoomSummary | null {
    const { sql } = this.ctx.storage;
    // initialize の済んでいない ID では、room の表が空で undefined になる
    const room = sql
      .exec<{ owner_id: string; ended_at: number | null }>('SELECT owner_id, ended_at FROM room')
      .toArray()[0];

    // 他人の部屋は、ない部屋と同じに見せる。終えた部屋も、もう戻れないので一覧に出さない
    // 寿命を過ぎた部屋は、alarm が遅れてまだ終わっていなくても、開けば終わるので出さない（S5）
    if (!room || room.owner_id !== ownerId || room.ended_at !== null || isRoomExpired(sql, Date.now())) {
      return null;
    }

    const { count } = sql.exec<{ count: number }>('SELECT count(*) AS count FROM participants').one();
    return { room: readRoomSnapshot(sql), participantCount: count };
  }

  /**
   * 管理者がホストを外したあとに、その人の部屋ごとに呼ぶ RPC（所見 Z5）。ホスト用の接続をすべて閉じ、進行の操作を通さなくする。
   *
   * ホストかどうかは接続を開くときにしか確かめない（P1）ので、外しただけでは、開いたままの接続から進行を続けられる。
   * code はつなぎ直さない 4404 にする。持ち主でないホストに返すものと同じで、外した人はもう持ち主ではない。
   * 回答者の接続は閉じず、部屋も終わらせない。誤って外したときに、D1 を Time Travel で戻せば続けられるようにするため。
   * 何度呼んでも結果は同じ
   */
  closeHostConnections(ownerId: string): void {
    const room = this.ctx.storage.sql.exec<{ owner_id: string }>('SELECT owner_id FROM room').toArray()[0];
    if (room?.owner_id !== ownerId) {
      return;
    }
    this.#refuseHostUntil = Date.now() + REFUSE_REMOVED_HOST_MS;
    for (const ws of this.ctx.getWebSockets()) {
      if (getAttachment(ws)?.role === 'host') {
        // まだ何も送っていない端末には、閉じたことが数十秒遅れて届くことがある（https://github.com/cloudflare/workerd/issues/7566）。
        // 届いた操作はすぐに捨てるので、遅れるのは表示だけ
        ws.close(CLOSE_CODES.room_not_found, 'room_not_found');
      }
    }
  }

  /**
   * WebSocket の接続を受け付ける。Worker が Origin・部屋 ID・ホストのセッションを確かめたあと、roomRequest で作った要求だけが来る。
   *
   * async にせず、await を1つも書かない。本数の確認から acceptWebSocket までに、別の接続が割り込まないようにするため（ADR 0004）
   */
  override fetch(request: Request): Response {
    const entry = readRoomEntry(request);
    // roomRequest が作った要求でなければ、Worker の作りの誤り。端末からは来ないので、HTTP の 404 で断る
    if (!entry) {
      return new Response(null, { status: 404 });
    }
    // initialize の済んでいない ID でも DO はでき、room の表が空になる。ない部屋として断る。
    // HTTP の 404 で断ると、ブラウザには 1006 にしか見えず、端末がつなぎ直し続けるので、受け付けてから code で閉じる
    const { sql } = this.ctx.storage;
    // alarm は遅れることがあるので、寿命を過ぎた部屋は、ここでも先に終える（S5）
    endRoomIfExpired(this.ctx, Date.now());
    const room = sql
      .exec<{ owner_id: string; ended_at: number | null }>('SELECT owner_id, ended_at FROM room')
      .toArray()[0];
    if (!room) {
      return refuseConnection('room_not_found');
    }

    if (entry.role === 'player') {
      const { response } = acceptConnection(this.ctx, null);
      // 受け付けた未確認の接続を時間切れで閉じられるよう、alarm を予定し直す
      scheduleAlarm(this.ctx);
      return response;
    }
    // ホスト用の入口。Worker がセッションから決めた ownerId が、部屋の持ち主と一致したときだけ host として受け付ける（S1・ADR 0003）。
    // 他人の部屋は、ない部屋と同じ 4404 にする（HTTP API の 404 と同じ）。終わったかどうかも知らせないよう、先に確かめる
    // 外されたばかりのホストも、もう持ち主ではないので同じにする
    if (entry.ownerId !== room.owner_id || Date.now() < this.#refuseHostUntil) {
      return refuseConnection('room_not_found');
    }
    // 終えた部屋は進められない。join・resume と同じ理由で閉じ、まだ続いているように見せない
    if (room.ended_at !== null) {
      return refuseConnection('room_ended');
    }
    const { response, accepted } = acceptConnection(this.ctx, entry);
    // 上限を超えて閉じた接続には送らない。101 を返す前に送っても、端末には開いたあとに届く
    if (accepted) {
      send(accepted, { type: 'hostReady', room: readRoomSnapshot(sql) });
      send(accepted, { type: 'participants', participants: readParticipants(sql) });
      resendCurrentPhase(this.ctx, accepted, Date.now());
    }
    return response;
  }

  /**
   * 端末からのメッセージを、protocol の zod で確かめてから、接続の attachment で振り分ける。
   * 休止から起きたときも、attachment は残っているので、同じ接続を同じ回答者として扱える（A1）
   */
  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    // 部屋の DO が閉じた接続（違反・replaced・room_ended など）からも、端末が close を返すまではメッセージが届く。
    // 数えると、違反で閉じたときに消した数から数え直せてしまうので、数えずに捨てる
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    const now = Date.now();
    // alarm は遅れることがあるので、開いたままの接続からの操作も、寿命を過ぎていれば先に部屋を終えて受け付けない（S5）。
    // 終えると、この接続も閉じる
    endRoomIfExpired(this.ctx, now);
    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }
    // 違反は、読む前に数える。形の正しいメッセージも、多すぎれば閉じる（ADR 0017）
    if (this.violations.countMessage(ws, now)) {
      return this.violations.close(ws);
    }
    // バイナリと長すぎるフレームは、画面のコードからは送られないので、1回で閉じる
    if (!isTextFrameWithinLimit(raw)) {
      return this.violations.close(ws);
    }
    const decoded = decodeClientMessage(raw);
    if (!decoded.success) {
      // 画面と API の版がずれたときは、正しい端末も送りうるので、1回では閉じない
      if (this.violations.countInvalid(ws, now)) {
        return this.violations.close(ws);
      }
      send(ws, { type: 'error', code: 'invalid_message' });
      return;
    }
    const message = decoded.data;

    // 未確認の接続からは join と resume だけを受け付ける（ADR 0004）
    const attachment = getAttachment(ws);
    if (attachment === null) {
      if (message.type === 'join') {
        return handleJoin(this.ctx, ws, message);
      }
      if (message.type === 'resume') {
        return handleResume(this.ctx, ws, message);
      }
      send(ws, { type: 'error', code: 'not_verified' });
      return;
    }

    // 進行操作は、attachment の role が host の接続からだけ受け付ける（S1・ADR 0003）。
    // 操作のたびに D1 を見ず、接続を開くときに書いた attachment だけで決める（P1）
    if (isHostCommand(message)) {
      if (attachment.role !== 'host') {
        send(ws, { type: 'error', code: 'not_host' });
        return;
      }
      return handleHostCommand(this.ctx, ws, message);
    }

    // 回答は回答者の接続からだけ受け付け、participantId は attachment から取る。
    // 本文に participantId を書いても decode が取り除くので、他人として答えられない（S4・ADR 0004）
    if (message.type === 'answer' && attachment.role === 'player') {
      return handleAnswer(this.ctx, ws, attachment.participantId, message);
    }
    // 確かめ済みの接続は、もう join も resume もできない。ホストの接続は回答者ではないので、回答もできない
    send(ws, { type: 'error', code: 'invalid_state' });
  }

  /**
   * 時間を過ぎた未確認の接続を閉じ、締切を過ぎた受付を締め切り、寿命を過ぎた部屋を終えてから、次の alarm を予定し直す（ADR 0004）。
   * 終わってから保存の期間を過ぎた部屋は、データをすべて消して、もう予定しない（S5）。
   * alarm は少なくとも1回動き、2回動くこともある。閉じた接続も、締め切った問題も、終えた部屋も、2回目には何もしないので、結果は変わらない
   */
  override async alarm(): Promise<void> {
    const now = Date.now();
    const { sql } = this.ctx.storage;
    // 片づけたあとにもう一度動いたときは、部屋の行がないので何もしない
    if (nextLifetimeDeadline(sql) === null) {
      return;
    }
    if (isPurgeDue(sql, now)) {
      return purgeRoom(this.ctx);
    }
    closeExpiredPending(this.ctx, now);
    closeAnsweringIfDue(this.ctx, now);
    endRoomIfExpired(this.ctx, now);
    scheduleAlarm(this.ctx);
  }

  override async webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
    this.violations.forget(ws);
  }

  override async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    this.violations.forget(ws);
  }
}
