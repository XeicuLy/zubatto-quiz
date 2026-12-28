import { httpErrorSchema, type HttpError } from '@zubatto-quiz/protocol';

import { ApiError } from './errors';

/** API を呼び、2xx 以外なら ApiError を投げる。応答の本文は、呼ぶ側が protocol のスキーマで読む */
// Hono の RPC で読まないのは、画面を API の実装に依存させないため。
// Cookie は、同じオリジンなので fetch が自動で付ける
export async function request(method: string, path: string, body?: unknown): Promise<Response> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new ApiError(response.status, await errorCodeOf(response));
  }
  return response;
}

/** 本文が protocol のエラーの形なら、そのコードを返す。JSON でない本文（csrf() の 403 など）や違う形なら null */
async function errorCodeOf(response: Response): Promise<HttpError['error'] | null> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = httpErrorSchema.safeParse(body);
  return parsed.success ? parsed.data.error : null;
}

/** query の retry に渡す。4xx はやり直さず、通信の失敗と 5xx は3回までやり直す */
// 4xx はやり直しても同じ答えなので、ログインが切れた（401）ことを、待たせずに知らせる
export function retryUnlessClientError(failureCount: number, error: Error): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
    return false;
  }
  return failureCount < 3;
}
