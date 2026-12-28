import { queryOptions } from '@tanstack/react-query';
import { meResponseSchema, type MeResponse } from '@zubatto-quiz/protocol';

import { request, retryUnlessClientError } from './request';

/** ログインしているホスト自身のこと。isAdmin は、画面の出し分けにだけ使う。守りは API の requireAdmin にある */
export async function fetchMe(): Promise<MeResponse> {
  const response = await request('GET', '/api/me');
  return meResponseSchema.parse(await response.json());
}

/** 管理画面の帯と、/admin/hosts を開く前の確かめが読む */
// staleTime は既定の0のままにし、移るたびに読み直す。管理者の印は、コマンドでいつでも外せるため
export const meQueryOptions = queryOptions({
  queryKey: ['me'],
  queryFn: fetchMe,
  retry: retryUnlessClientError,
});
