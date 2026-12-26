import { MAX_ROOMS_PER_HOST } from '@zubatto-quiz/protocol';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDb } from '@/db';
import { rooms } from '@/db/schema';

import { resetHosts } from '../../test/host-request';
import { addRoom } from './repository';

const db = createDb(env.DB);

beforeEach(resetHosts);

/** 部屋の ID の形（64桁の16進）の、重ならない値。D1 の行だけを見るテストなので、部屋の DO は作らない */
const roomIdOf = (n: number) => n.toString(16).padStart(64, '0');

/** ownerId の部屋の行を count 個、直に入れる */
async function fillRooms(ownerId: string, count: number) {
  await db.insert(rooms).values(Array.from({ length: count }, (_, i) => ({ id: roomIdOf(i), ownerId })));
}
const countOf = (ownerId: string) => db.$count(rooms, eq(rooms.ownerId, ownerId));

const NEW_ROOM = roomIdOf(1_000);

describe('部屋の行を入れるときの、ホストごとの数の上限（所見 A6）', () => {
  it('上限の1つ手前なら入れて true を返す', async () => {
    await fillRooms('alice', MAX_ROOMS_PER_HOST - 1);

    expect(await addRoom(db, { ownerId: 'alice', roomId: NEW_ROOM })).toBe(true);
    expect(await countOf('alice')).toBe(MAX_ROOMS_PER_HOST);
  });

  it('上限まであれば入れずに false を返し、前からある部屋の行は消さない', async () => {
    await fillRooms('alice', MAX_ROOMS_PER_HOST);

    expect(await addRoom(db, { ownerId: 'alice', roomId: NEW_ROOM })).toBe(false);
    expect(await countOf('alice')).toBe(MAX_ROOMS_PER_HOST);
    expect(await db.$count(rooms, eq(rooms.id, NEW_ROOM))).toBe(0);
  });

  it('上限の1つ手前で同時に5つ入れても、1つだけ入る', async () => {
    await fillRooms('alice', MAX_ROOMS_PER_HOST - 1);

    const added = await Promise.all(
      Array.from({ length: 5 }, (_, i) => addRoom(db, { ownerId: 'alice', roomId: roomIdOf(1_000 + i) })),
    );

    expect(added.filter(Boolean)).toHaveLength(1);
    expect(await countOf('alice')).toBe(MAX_ROOMS_PER_HOST);
  });

  it('数えるのはホストごと。ほかのホストが上限でも入る', async () => {
    await fillRooms('mallory', MAX_ROOMS_PER_HOST);

    expect(await addRoom(db, { ownerId: 'alice', roomId: NEW_ROOM })).toBe(true);
  });
});
