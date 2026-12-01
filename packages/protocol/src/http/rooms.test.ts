import { describe, expect, it } from 'vitest';

import { MAX_PARTICIPANTS } from '../ws/server-messages.ts';
import { listRoomsResponseSchema } from './rooms.ts';

const openRoom = {
  roomId: 'a'.repeat(64),
  room: { title: '忘年会クイズ', questionCount: 3, phase: 'accepting', questionIndex: 1 },
  participantCount: 12,
  createdAt: '2026-11-29T11:00:00.000Z',
};

describe('listRoomsResponseSchema（ADR 0018）', () => {
  it('部屋の ID・部屋の今の状態の要約・参加者の数・作った時刻を持つ', () => {
    expect(listRoomsResponseSchema.parse({ rooms: [openRoom] })).toEqual({ rooms: [openRoom] });
  });

  it('開いている部屋が無ければ、空の並び', () => {
    expect(listRoomsResponseSchema.parse({ rooms: [] })).toEqual({ rooms: [] });
  });

  it.each([
    ['部屋の ID が64桁の16進でない', { ...openRoom, roomId: 'A'.repeat(64) }],
    ['参加者の数が上限を超える', { ...openRoom, participantCount: MAX_PARTICIPANTS + 1 }],
    ['参加者の数が負', { ...openRoom, participantCount: -1 }],
    ['作った時刻が ISO 8601 でない', { ...openRoom, createdAt: '11月29日' }],
  ])('%s 行は通さない', (_, room) => {
    expect(listRoomsResponseSchema.safeParse({ rooms: [room] }).success).toBe(false);
  });
});
