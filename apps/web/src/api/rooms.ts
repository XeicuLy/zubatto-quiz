import { queryOptions } from '@tanstack/react-query';
import {
  createRoomResponseSchema,
  listRoomsResponseSchema,
  type CreateRoomRequest,
  type CreateRoomResponse,
  type OpenRoom,
} from '@zubatto-quiz/protocol';

import { request, retryUnlessClientError } from './request';

/** 問題セットから部屋を作る。この時点の問題セットを写して使うので、あとで編集しても反映されない */
// やり直すと部屋が2つできるので、useMutation の既定のまま、失敗してもやり直さない
export async function createRoom(questionSetId: string): Promise<CreateRoomResponse> {
  // request() の本文は unknown なので、ここで protocol の型を付ける。要求の形が変わったら tsc が落ちる
  const response = await request('POST', '/api/rooms', { questionSetId } satisfies CreateRoomRequest);
  return createRoomResponseSchema.parse(await response.json());
}

/** 自分の開いている部屋を、作った新しい順に返す。終えた部屋は入らない */
export async function fetchOpenRooms(): Promise<OpenRoom[]> {
  const response = await request('GET', '/api/rooms');
  return listRoomsResponseSchema.parse(await response.json()).rooms;
}

export const openRoomsQueryOptions = queryOptions({
  queryKey: ['rooms'],
  queryFn: fetchOpenRooms,
  retry: retryUnlessClientError,
});
