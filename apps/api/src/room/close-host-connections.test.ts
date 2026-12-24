import { CLOSE_CODES } from '@zubatto-quiz/protocol';
import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { closeOf, connect, connectHost, exchange, joinPlayer, newRoom, nextOf } from '../../test/room-socket';
import type { RoomDurableObject } from './room-do';

const removed = { code: CLOSE_CODES.room_not_found, reason: 'room_not_found' };

describe('部屋の DO の closeHostConnections（外したホストの接続を閉じる、所見 Z5）', () => {
  it('ホスト用の接続を、開いているものすべて 4404 で閉じる', async () => {
    const stub = await newRoom('alice');
    const pc = await connectHost(stub);
    const phone = await connectHost(stub);

    await stub.closeHostConnections('alice');

    expect(await pc.closed).toEqual(removed);
    expect(await phone.closed).toEqual(removed);
  });

  it('回答者と未確認の接続は閉じず、部屋も終わらせない', async () => {
    const stub = await newRoom('alice');
    const host = await connectHost(stub);
    const taro = await joinPlayer(stub, 'たろう');
    const pending = await connect(stub, { role: 'player' });

    await stub.closeHostConnections('alice');
    await host.closed;

    // 回答者は、そのあとに入った人の知らせも受け取れる
    await joinPlayer(stub, 'はなこ');
    expect(await nextOf(taro, 'participants')).toMatchObject({ participants: expect.any(Array) });
    expect(taro.ws.readyState).toBe(WebSocket.OPEN);
    expect(pending.readyState).toBe(WebSocket.OPEN);
    expect(await stub.summary('alice')).toMatchObject({ room: { phase: 'lobby' }, participantCount: 2 });
  });

  it('休止から起きたときも、前からつながっていたホストの接続を閉じる', async () => {
    const stub = await newRoom('alice');
    const host = await connectHost(stub);
    await evictDurableObject(stub);

    await stub.closeHostConnections('alice');

    expect(await host.closed).toEqual(removed);
  });

  it('閉じたあと、端末が close を返すまでに届いた操作は通らない', async () => {
    const stub = await newRoom('alice');
    await connectHost(stub);

    const endedAt = await runInDurableObject(stub, async (instance: RoomDurableObject, state) => {
      const [ws] = state.getWebSockets();
      if (!ws) throw new Error('ホストの接続がない');
      instance.closeHostConnections('alice');
      await instance.webSocketMessage(ws, JSON.stringify({ type: 'endRoom' }));
      return state.storage.sql.exec<{ ended_at: number | null }>('SELECT ended_at FROM room').one().ended_at;
    });

    expect(endedAt).toBeNull();
  });

  it('requireHost を通ってから、閉じたあとに届いたホストの接続は、4404 で断る', async () => {
    const stub = await newRoom('alice');
    await stub.closeHostConnections('alice');

    const late = await connect(stub, { role: 'host', ownerId: 'alice' });

    expect(await closeOf(late)).toEqual(removed);
    // 回答者は、そのあとも入れる
    expect((await joinPlayer(stub, 'たろう')).ws.readyState).toBe(WebSocket.OPEN);
  });

  it('断る印は休止で消える（D1 を Time Travel で戻したホストは、同じ部屋に戻れる）', async () => {
    const stub = await newRoom('alice');
    await stub.closeHostConnections('alice');
    await evictDurableObject(stub);

    const host = await connectHost(stub);

    expect(await exchange(host, { type: 'showQuestion', questionIndex: 0 })).toEqual([
      expect.objectContaining({ type: 'questionShown' }),
    ]);
  });

  it('ほかのホストの ID で呼ばれても、何も閉じない（S1）', async () => {
    const stub = await newRoom('alice');
    const host = await connectHost(stub);

    await stub.closeHostConnections('mallory');

    expect(await exchange(host, { type: 'showQuestion', questionIndex: 0 })).toEqual([
      expect.objectContaining({ type: 'questionShown' }),
    ]);
  });

  it('initialize していない部屋では、何もしない', async () => {
    const stub = env.ROOM.get(env.ROOM.newUniqueId());

    expect(await stub.closeHostConnections('alice')).toBeUndefined();
  });
});
