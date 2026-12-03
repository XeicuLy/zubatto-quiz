import { CLOSE_CODES, MAX_CLIENT_MESSAGE_LENGTH } from '@zubatto-quiz/protocol';
import { runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  connect,
  connectHost,
  exchange,
  joinPlayer,
  messageReader,
  newRoom,
  newToken,
  nextOf,
  resumePlayer,
  type RoomStub,
} from '../../test/room-socket';
import type { RoomDurableObject } from './room-do';
import { MAX_INVALID_MESSAGES, MAX_MESSAGES_PER_WINDOW, MESSAGE_WINDOW_MS } from './violations';

const violation = { code: CLOSE_CODES.message_violation, reason: 'message_violation' };
const invalidMessage = { type: 'error', code: 'invalid_message' };
const invalidState = { type: 'error', code: 'invalid_state' };

/** 確かめ済みの接続に送ると、いつも invalid_state で断られ、状態を変えない、形の正しいメッセージ */
const harmless = () => JSON.stringify({ type: 'resume', token: newToken() });

/** 部屋の DO が、違反を数えている接続の本数 */
const trackedConnections = (stub: RoomStub) =>
  runInDurableObject(stub, (instance: RoomDurableObject) => instance.violations.size);

describe('壊れたメッセージ（ADR 0017）', () => {
  it(`${MAX_INVALID_MESSAGES - 1}回までは invalid_message を返して開いたままにし、${MAX_INVALID_MESSAGES}回目で 4429 で閉じる`, async () => {
    const stub = await newRoom();
    const host = await connectHost(stub);

    // JSON として読めないものと、JSON だが仕様に合わないものを、どちらも数える
    for (let i = 1; i < MAX_INVALID_MESSAGES; i++) {
      host.ws.send(i % 2 === 0 ? 'not json' : JSON.stringify({ type: 'unknown' }));
      expect(await host.next()).toEqual(invalidMessage);
    }
    expect(host.ws.readyState).toBe(WebSocket.OPEN);

    host.ws.send('not json');
    expect(await host.closed).toEqual(violation);
  });

  it('1回の誤りでは切れず、そのあとの操作もふだんどおり受け付ける', async () => {
    const stub = await newRoom();
    const host = await connectHost(stub);

    host.ws.send('not json');
    expect(await host.next()).toEqual(invalidMessage);

    expect(await exchange(host, { type: 'showQuestion', questionIndex: 0 })).toEqual([
      expect.objectContaining({ type: 'questionShown' }),
    ]);
    expect(host.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('未確認の接続も、同じ回数で閉じる', async () => {
    const stub = await newRoom();
    const ws = await connect(stub, { role: 'player' });
    const next = messageReader(ws);
    const closed = new Promise((resolve) =>
      ws.addEventListener('close', ({ code, reason }) => resolve({ code, reason })),
    );

    for (let i = 1; i < MAX_INVALID_MESSAGES; i++) {
      ws.send('not json');
      expect(await next()).toEqual(invalidMessage);
    }
    ws.send('not json');
    expect(await closed).toEqual(violation);
  });

  it.each([
    ['バイナリ', () => new Uint8Array([123, 125])],
    ['上限より長い文字列', () => 'x'.repeat(MAX_CLIENT_MESSAGE_LENGTH + 1)],
  ])('%s は、1回で 4429 で閉じる', async (_case, frame) => {
    const stub = await newRoom();
    const host = await connectHost(stub);

    host.ws.send(frame());
    expect(await host.closed).toEqual(violation);
  });
});

describe('多すぎるメッセージ（ADR 0017）', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it(`${MESSAGE_WINDOW_MS / 1000}秒に${MAX_MESSAGES_PER_WINDOW}通までは受け付け、それを超えたら 4429 で閉じる`, async () => {
    const stub = await newRoom();
    const host = await connectHost(stub);

    for (let i = 0; i < MAX_MESSAGES_PER_WINDOW; i++) {
      host.ws.send(harmless());
    }
    for (let i = 0; i < MAX_MESSAGES_PER_WINDOW; i++) {
      expect(await host.next()).toEqual(invalidState);
    }
    expect(host.ws.readyState).toBe(WebSocket.OPEN);

    host.ws.send(harmless());
    expect(await host.closed).toEqual(violation);
  });

  it('窓が過ぎれば、また同じ数だけ送れる', async () => {
    // 部屋の DO もテストと同じ isolate で動くので、Date.now() の値をテストから進められる
    vi.useFakeTimers({ toFake: ['Date'] });
    const stub = await newRoom();
    const host = await connectHost(stub);

    for (const _window of [1, 2]) {
      for (let i = 0; i < MAX_MESSAGES_PER_WINDOW; i++) {
        host.ws.send(harmless());
        expect(await host.next()).toEqual(invalidState);
      }
      vi.setSystemTime(Date.now() + MESSAGE_WINDOW_MS);
    }
    expect(host.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('ふつうの速さの操作（回答、つなぎ直したあとの resume、ホストの続けての進行操作）では切れない', async () => {
    const stub = await newRoom('alice', 2);
    const host = await connectHost(stub);
    const token = newToken();
    const taro = await joinPlayer(stub, 'たろう', token);
    const player = { ws: taro.ws, next: taro.next };
    const send = (ws: WebSocket, message: object) => ws.send(JSON.stringify(message));

    for (const questionIndex of [0, 1]) {
      send(host.ws, { type: 'showQuestion', questionIndex });
      send(host.ws, { type: 'startAnswering', questionIndex });
      await nextOf(player, 'answeringStarted');
      send(player.ws, { type: 'answer', questionId: `q-${questionIndex + 1}`, choiceIndex: 0, elapsedMs: 1_000 });
      await nextOf(player, 'answerAccepted');
      // 回答のボタンの2度押し。断られるが、違反には数えない
      send(player.ws, { type: 'answer', questionId: `q-${questionIndex + 1}`, choiceIndex: 0, elapsedMs: 1_000 });
      send(host.ws, { type: 'closeAnswering', questionIndex });
      send(host.ws, { type: 'revealFastest', questionIndex });
      await nextOf(host, 'fastest');
    }
    send(host.ws, { type: 'showFinalRanking' });
    await nextOf(host, 'finalRanking');

    // 回線が切れて、同じ秘密でつなぎ直す
    taro.ws.close(1000);
    const resumed = await resumePlayer(stub, token);
    await nextOf(resumed, 'resumed');

    expect(host.ws.readyState).toBe(WebSocket.OPEN);
    expect(resumed.ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe('閉じかけの接続', () => {
  it('部屋の DO が閉じたあと、端末が close を返すまでに届いたメッセージは、数えず、処理もしない', async () => {
    const stub = await newRoom();
    await connectHost(stub);

    const result = await runInDurableObject(stub, async (instance: RoomDurableObject, state) => {
      const [ws] = state.getWebSockets();
      if (!ws) throw new Error('ホストの接続がない');
      // 違反で閉じたあとの接続と同じ CLOSING にする。数え直しから始められると、窓の上限が効かない
      ws.close(CLOSE_CODES.message_violation, 'message_violation');
      await instance.webSocketMessage(ws, 'not json');
      await instance.webSocketMessage(ws, JSON.stringify({ type: 'endRoom' }));
      const { endedAt } = state.storage.sql
        .exec<{ endedAt: number | null }>('SELECT ended_at AS endedAt FROM room')
        .one();
      return { tracked: instance.violations.size, endedAt };
    });

    expect(result).toEqual({ tracked: 0, endedAt: null });
  });
});

describe('数の後始末', () => {
  it('端末が閉じた接続の数は、部屋の DO から消える', async () => {
    const stub = await newRoom();
    const host = await connectHost(stub);
    await exchange(host, { type: 'showQuestion', questionIndex: 0 });
    expect(await trackedConnections(stub)).toBe(1);

    host.ws.close(1000);

    await vi.waitFor(async () => expect(await trackedConnections(stub)).toBe(0));
  });

  it('違反で閉じた接続の数は、部屋の DO から消える', async () => {
    const stub = await newRoom();
    const host = await connectHost(stub);

    host.ws.send(new Uint8Array([0]));
    await host.closed;

    await vi.waitFor(async () => expect(await trackedConnections(stub)).toBe(0));
  });

  it('部屋の DO が閉じた接続（部屋を終える）の数も、部屋の DO から消える', async () => {
    const stub = await newRoom();
    const host = await connectHost(stub);
    const taro = await joinPlayer(stub, 'たろう');
    expect(await trackedConnections(stub)).toBe(1);

    host.ws.send(JSON.stringify({ type: 'endRoom' }));
    await Promise.all([host.closed, taro.closed]);

    await vi.waitFor(async () => expect(await trackedConnections(stub)).toBe(0));
  });
});
