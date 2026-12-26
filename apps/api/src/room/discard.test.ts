import { runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

import { newRoom } from '../../test/room-socket';

type RoomStub = Awaited<ReturnType<typeof newRoom>>;

/** 部屋の DO に残っている、部屋と問題の行の数と、alarm の予定 */
const leftoverOf = (stub: RoomStub) =>
  runInDurableObject(stub, async (_instance, state) => {
    const count = (table: 'room' | 'questions') =>
      state.storage.sql.exec<{ count: number }>(`SELECT count(*) AS count FROM ${table}`).one().count;
    return { room: count('room'), questions: count('questions'), alarm: await state.storage.getAlarm() };
  });

describe('部屋の DO の discard（上限で断った部屋を片づける、所見 A6）', () => {
  it('持ち主が呼ぶと、写した問題と寿命の予定ごと消し、ない部屋になる', async () => {
    const stub = await newRoom('alice', 2);

    await stub.discard('alice');

    expect(await leftoverOf(stub)).toEqual({ room: 0, questions: 0, alarm: null });
    expect(await stub.summary('alice')).toBeNull();
  });

  it('ほかのホストが呼んでも、何も消さない（S1）', async () => {
    const stub = await newRoom('alice', 2);

    await stub.discard('mallory');

    expect(await leftoverOf(stub)).toEqual({ room: 1, questions: 2, alarm: expect.any(Number) });
  });
});
