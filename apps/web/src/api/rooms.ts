import { queryOptions } from '@tanstack/react-query';
import {
  createRoomResponseSchema,
  listRoomsResponseSchema,
  type CreateRoomRequest,
  type CreateRoomResponse,
  type OpenRoom,
} from '@zubatto-quiz/protocol';

import { request, retryUnlessClientError } from './request';

/**
 * 問題セットから部屋を作る（POST /api/rooms、F1）。要求と応答の形は protocol の http/rooms.ts にある。
 * 部屋は、この時点の問題セットを写して使うので、あとで編集しても反映されない（ADR 0002）。
 * やり直すと部屋が2つできるので、useMutation の既定のまま、失敗してもやり直さない
 */
export async function createRoom(questionSetId: string): Promise<CreateRoomResponse> {
  // request() の本文は unknown なので、ここで protocol の型を付ける。要求の形が変わったら tsc が落ちる（ADR 0011）
  const response = await request('POST', '/api/rooms', { questionSetId } satisfies CreateRoomRequest);
  return createRoomResponseSchema.parse(await response.json());
}

/**
 * 自分の開いている部屋（GET /api/rooms、ADR 0018）。作った新しい順で、終えた部屋は入らない。
 * 部屋の状態は、API が部屋ごとに今の値を尋ねて入れるので、staleTime は既定の0のまま、一覧を開くたびに読み直す
 */
export async function fetchOpenRooms(): Promise<OpenRoom[]> {
  const response = await request('GET', '/api/rooms');
  return listRoomsResponseSchema.parse(await response.json()).rooms;
}

export const openRoomsQueryOptions = queryOptions({
  queryKey: ['rooms'],
  queryFn: fetchOpenRooms,
  retry: retryUnlessClientError,
});
