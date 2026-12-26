import * as z from 'zod';

import { MAX_PARTICIPANTS, roomSnapshotSchema } from '../ws/server-messages.ts';

/**
 * 部屋を作る HTTP API（/api/rooms）の要求と応答の形（F1・ADR 0002）。ホストだけが使える（S1）。
 *
 * - GET  /api/rooms  → 200 ListRoomsResponse
 * - POST /api/rooms  CreateRoomRequest → 201 CreateRoomResponse
 *
 * 自分の問題セットから部屋を作る。他人のセットとないセットは、どちらも 404 にする。上限まで部屋を持っていれば 409 limit_reached。
 * 一覧は、自分の部屋のうち、終わっていないものだけを返す（ADR 0018）。
 * エラーは http/errors.ts の形で返す
 */

/**
 * 1人のホストが同時に持てる（終えていない）部屋の数。部屋の DO と保存領域を、1人で際限なく作れないようにする（所見 A6、ADR 0018）。
 * 一覧（GET /api/rooms）が返す数の上限も同じ値にし、上限で断られたホストが、終える部屋を必ず一覧で見つけられるようにする。
 * API はこれを超える作成を 409 limit_reached で断り、画面は断られたときの文にこの数を出す
 */
export const MAX_ROOMS_PER_HOST = 20;

/**
 * 部屋の ID。推測できない64桁の16進（S3）。参加用の URL と WebSocket の経路に入る。
 * Go へ置き換えるときも、32バイトの乱数を16進にすれば同じ形になる
 */
export const roomIdSchema = z.string().regex(/^[0-9a-f]{64}$/);
export type RoomId = z.infer<typeof roomIdSchema>;

export const createRoomRequestSchema = z.object({ questionSetId: z.uuid() });
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;

export const createRoomResponseSchema = z.object({
  roomId: roomIdSchema,
  /** 回答者に共有する参加用の URL（F1・F2）。画面の Worker のオリジンの /r/:roomId */
  joinUrl: z.url(),
});
export type CreateRoomResponse = z.infer<typeof createRoomResponseSchema>;

/**
 * 一覧の1行（ADR 0018）。部屋の状態は D1 に写さず、一覧を返すたびに部屋の DO に尋ねる。
 * room は hostReady などと同じ要約なので、進行の画面と同じ言葉で段階を出せる
 */
export const openRoomSchema = z.object({
  roomId: roomIdSchema,
  room: roomSnapshotSchema,
  participantCount: z.int().min(0).max(MAX_PARTICIPANTS),
  createdAt: z.iso.datetime(),
});
export type OpenRoom = z.infer<typeof openRoomSchema>;

/** 作った新しい順に並べる */
export const listRoomsResponseSchema = z.object({ rooms: z.array(openRoomSchema) });
export type ListRoomsResponse = z.infer<typeof listRoomsResponseSchema>;
