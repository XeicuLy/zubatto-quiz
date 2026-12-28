import type { HttpError } from '@zubatto-quiz/protocol';

/**
 * API が 2xx 以外を返した。code は応答の本文の error で、読めたときだけ入る。
 * 本文が JSON でない応答（Hono が返す 403 など）では null になるので、まず status で見分ける
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: HttpError['error'] | null = null,
  ) {
    super(`API が ${status} を返した`);
    this.name = 'ApiError';
  }
}
