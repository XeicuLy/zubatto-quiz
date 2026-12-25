import { CLOSE_CODES } from '@zubatto-quiz/protocol';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  closeOf,
  connect,
  connectHost,
  exchange,
  joinPlayer,
  newRoom,
  newToken,
  resumePlayer,
  testQuestion,
  type RoomStub,
} from '../../test/room-socket';
import { ENDED_ROOM_RETENTION_MS, ROOM_LIFETIME_MS } from './lifetime';
import { JOIN_TIMEOUT_MS } from './pending-timeout';

const roomEnded = { code: CLOSE_CODES.room_ended, reason: 'room_ended' };
const roomNotFound = { code: CLOSE_CODES.room_not_found, reason: 'room_not_found' };
const host = { role: 'host', ownerId: 'alice' } as const;
const player = { role: 'player' } as const;

const alarmOf = (stub: RoomStub) => runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());

/** 部屋を終えた時刻。終わっていなければ null */
const endedAtOf = (stub: RoomStub) =>
  runInDurableObject(
    stub,
    (_instance, state) =>
      state.storage.sql.exec<{ ended_at: number | null }>('SELECT ended_at FROM room').one().ended_at,
  );

const phaseOf = (stub: RoomStub) =>
  runInDurableObject(
    stub,
    (_instance, state) => state.storage.sql.exec<{ phase: string }>('SELECT phase FROM room').one().phase,
  );

/** 部屋の表に残っている行の数。当てた版の記録（schema_migrations）は、部屋のデータではないので数えない */
const rowCountsOf = (stub: RoomStub) =>
  runInDurableObject(stub, (_instance, state) =>
    Object.fromEntries(
      ['room', 'questions', 'participants', 'answers', 'question_scores'].map((table) => [
        table,
        state.storage.sql.exec<{ count: number }>(`SELECT count(*) AS count FROM ${table}`).one().count,
      ]),
    ),
  );
const noRows = { room: 0, questions: 0, participants: 0, answers: 0, question_scores: 0 };

async function endByHost(stub: RoomStub) {
  const socket = await connectHost(stub);
  socket.ws.send(JSON.stringify({ type: 'endRoom' }));
  await socket.closed;
}

describe('部屋の寿命と片づけ（S5）', () => {
  let now: number;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    now = Date.now();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = (ms: number) => vi.setSystemTime((now += ms));

  describe('終わらせていない部屋', () => {
    it('作ってから3日で終わり、ホストも回答者も room_ended で閉じる', async () => {
      const stub = await newRoom();
      const hostSocket = await connectHost(stub);
      const taro = await joinPlayer(stub, 'たろう');

      advance(ROOM_LIFETIME_MS);

      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await hostSocket.closed).toEqual(roomEnded);
      expect(await taro.closed).toEqual(roomEnded);
      expect(await endedAtOf(stub)).toBe(now);
      expect(await stub.summary('alice')).toBeNull();
    });

    it('3日より前の alarm では終わらず、3日の時刻に予定し直す', async () => {
      const createdAt = now;
      const stub = await newRoom();

      advance(ROOM_LIFETIME_MS - 1);
      await runDurableObjectAlarm(stub);

      expect(await endedAtOf(stub)).toBeNull();
      expect(await alarmOf(stub)).toBe(createdAt + ROOM_LIFETIME_MS);
    });

    it('未確認の接続や回答の締切で alarm を使ったあとも、寿命の予定が残る', async () => {
      const createdAt = now;
      const stub = await newRoom();
      const hostSocket = await connectHost(stub);
      await connect(stub, player);
      advance(JOIN_TIMEOUT_MS);
      await runDurableObjectAlarm(stub);
      expect(await alarmOf(stub)).toBe(createdAt + ROOM_LIFETIME_MS);

      await exchange(hostSocket, { type: 'showQuestion', questionIndex: 0 });
      await exchange(hostSocket, { type: 'startAnswering', questionIndex: 0 });
      advance(testQuestion(1).limitMs);
      await runDurableObjectAlarm(stub);
      expect(await alarmOf(stub)).toBe(createdAt + ROOM_LIFETIME_MS);
    });

    it('DO が休止して起きたあとも、寿命で終わる', async () => {
      const stub = await newRoom();
      const taro = await joinPlayer(stub, 'たろう');

      await evictDurableObject(stub);
      advance(ROOM_LIFETIME_MS);

      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await taro.closed).toEqual(roomEnded);
      expect(await endedAtOf(stub)).toBe(now);
    });

    it('alarm が遅れていても、寿命を過ぎた部屋へのつなぎは、終わった部屋として断る', async () => {
      const stub = await newRoom();
      advance(ROOM_LIFETIME_MS);

      expect(await closeOf(await connect(stub, host))).toEqual(roomEnded);
      expect(await endedAtOf(stub)).toBe(now);
    });

    it('alarm が遅れていても、寿命を過ぎたら、開いたままの接続の操作を受け付けずに終わる', async () => {
      const stub = await newRoom();
      const hostSocket = await connectHost(stub);
      const taro = await joinPlayer(stub, 'たろう');
      advance(ROOM_LIFETIME_MS);

      hostSocket.ws.send(JSON.stringify({ type: 'showQuestion', questionIndex: 0 }));

      expect(await hostSocket.closed).toEqual(roomEnded);
      expect(await taro.closed).toEqual(roomEnded);
      expect(await phaseOf(stub)).toBe('lobby');
    });

    it('alarm が遅れていても、寿命を過ぎたら、開いていた未確認の接続からは参加できない', async () => {
      const stub = await newRoom();
      const pending = await connect(stub, player);
      const closed = closeOf(pending);
      advance(ROOM_LIFETIME_MS);

      pending.send(JSON.stringify({ type: 'join', name: 'たろう', token: newToken() }));

      expect(await closed).toEqual(roomEnded);
      expect(await rowCountsOf(stub)).toMatchObject({ participants: 0 });
    });

    it('alarm が遅れていても、寿命を過ぎた部屋は、進行中の部屋の一覧に出さない', async () => {
      const stub = await newRoom();
      advance(ROOM_LIFETIME_MS - 1);
      expect(await stub.summary('alice')).not.toBeNull();

      advance(1);
      expect(await stub.summary('alice')).toBeNull();
    });
  });

  describe('終わった部屋', () => {
    it('終わってから7日で、名前・回答・問題がすべて消え、次の予定も残らない', async () => {
      const stub = await newRoom();
      const hostSocket = await connectHost(stub);
      const taro = await joinPlayer(stub, 'たろう');
      await exchange(hostSocket, { type: 'showQuestion', questionIndex: 0 });
      await exchange(hostSocket, { type: 'startAnswering', questionIndex: 0 });
      await exchange(taro, { type: 'answer', questionId: 'q-1', choiceIndex: 0, elapsedMs: 1_000 });
      await exchange(hostSocket, { type: 'closeAnswering', questionIndex: 0 });
      hostSocket.ws.send(JSON.stringify({ type: 'endRoom' }));
      await hostSocket.closed;
      expect(await rowCountsOf(stub)).toEqual({
        room: 1,
        questions: 1,
        participants: 1,
        answers: 1,
        question_scores: 1,
      });
      expect(await alarmOf(stub)).toBe(now + ENDED_ROOM_RETENTION_MS);

      advance(ENDED_ROOM_RETENTION_MS);

      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await rowCountsOf(stub)).toEqual(noRows);
      expect(await alarmOf(stub)).toBeNull();
    });

    it('7日より前は残り、遊んだ人には部屋が終わったことを返す', async () => {
      const stub = await newRoom();
      const token = newToken();
      await joinPlayer(stub, 'たろう', token);
      await endByHost(stub);

      advance(ENDED_ROOM_RETENTION_MS - 1);
      await runDurableObjectAlarm(stub);

      const { closed } = await resumePlayer(stub, token);
      expect(await closed).toEqual(roomEnded);
    });

    it('寿命で終わった部屋も、終わってから7日で消える。間に休止をはさんでもよい', async () => {
      const stub = await newRoom();
      advance(ROOM_LIFETIME_MS);
      await runDurableObjectAlarm(stub);
      await evictDurableObject(stub);

      advance(ENDED_ROOM_RETENTION_MS);

      expect(await runDurableObjectAlarm(stub)).toBe(true);
      expect(await rowCountsOf(stub)).toEqual(noRows);
    });
  });

  describe('片づいた部屋', () => {
    /** 終えてから7日たち、片づいた部屋 */
    async function purgedRoom() {
      const stub = await newRoom();
      await endByHost(stub);
      advance(ENDED_ROOM_RETENTION_MS);
      await runDurableObjectAlarm(stub);
      return stub;
    }

    it.each([
      ['片づけた直後', async () => {}],
      ['休止をはさんだあと', (stub: RoomStub) => evictDurableObject(stub)],
    ])('%s も、ホストと回答者のどちらにも、ない部屋として答える', async (_when, prepare) => {
      const stub = await purgedRoom();
      await prepare(stub);

      expect(await closeOf(await connect(stub, host))).toEqual(roomNotFound);
      expect(await closeOf(await connect(stub, player))).toEqual(roomNotFound);
      expect(await stub.summary('alice')).toBeNull();
      expect(await alarmOf(stub)).toBeNull();
    });

    it('alarm がもう一度動いても、落ちずに何もしない', async () => {
      const stub = await purgedRoom();

      await runInDurableObject(stub, (instance) => instance.alarm());

      expect(await rowCountsOf(stub)).toEqual(noRows);
      expect(await alarmOf(stub)).toBeNull();
    });

    it('片づけるときに開いていた未確認の接続は、room_not_found で閉じる', async () => {
      const stub = await newRoom();
      await endByHost(stub);
      advance(ENDED_ROOM_RETENTION_MS);
      const closed = closeOf(await connect(stub, player));

      await runDurableObjectAlarm(stub);

      expect(await closed).toEqual(roomNotFound);
    });
  });

  describe('寿命の仕組みより前に作った、alarm の予定がない部屋', () => {
    const forgetAlarm = (stub: RoomStub) => runInDurableObject(stub, (_instance, state) => state.storage.deleteAlarm());

    it('次に起きたときに、寿命の予定が入る', async () => {
      const createdAt = now;
      const stub = await newRoom();
      await forgetAlarm(stub);
      await evictDurableObject(stub);

      expect(await alarmOf(stub)).toBe(createdAt + ROOM_LIFETIME_MS);
    });

    it('終わっていた部屋なら、次に起きたときに、片づけの予定が入る', async () => {
      const stub = await newRoom();
      await endByHost(stub);
      await forgetAlarm(stub);
      await evictDurableObject(stub);

      expect(await alarmOf(stub)).toBe(now + ENDED_ROOM_RETENTION_MS);
    });
  });
});
