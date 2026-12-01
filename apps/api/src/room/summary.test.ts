import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { connectHost, exchange, joinPlayer, newRoom } from '../../test/room-socket';

describe('部屋の DO の summary（ADR 0018）', () => {
  it('持ち主には、部屋の今の状態の要約と参加者の数を返す', async () => {
    const stub = await newRoom('alice', 2);
    await joinPlayer(stub, 'たろう');
    await joinPlayer(stub, 'はなこ');

    expect(await stub.summary('alice')).toEqual({
      room: { title: 'テストの部屋', questionCount: 2, phase: 'lobby', questionIndex: null },
      participantCount: 2,
    });
  });

  it('進んだ部屋では、今の段階と何問目かを返す', async () => {
    const stub = await newRoom('alice', 2);
    const host = await connectHost(stub);
    await exchange(host, { type: 'showQuestion', questionIndex: 0 });

    expect(await stub.summary('alice')).toMatchObject({ room: { phase: 'question', questionIndex: 0 } });
  });

  it('ほかのホストには、ない部屋と同じ null を返す（S1）', async () => {
    const stub = await newRoom('alice');

    expect(await stub.summary('mallory')).toBeNull();
  });

  it('終えた部屋は null を返す', async () => {
    const stub = await newRoom('alice');
    const host = await connectHost(stub);
    host.ws.send(JSON.stringify({ type: 'endRoom' }));
    await host.closed;

    expect(await stub.summary('alice')).toBeNull();
  });

  it('initialize していない部屋は null を返す', async () => {
    const stub = env.ROOM.get(env.ROOM.newUniqueId());

    expect(await stub.summary('alice')).toBeNull();
  });
});
