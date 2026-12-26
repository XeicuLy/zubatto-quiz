import { ApiError } from '@/api/errors';

/**
 * 失敗の種類。画面は、この種類で文と導線を選ぶ（ActionError・LoadErrorCard）。
 * - unauthorized: ログインが切れた（401）。ログインし直す導線を出す
 * - notFound: ない、または他人のもの（404, S1）
 * - conflict: ほかの操作とぶつかった（409）
 * - limitReached: 持てる数の上限に達していて、作れない（409 limit_reached、所見 A6）。問題セットは消せば、部屋は終えれば作れる
 * - offline: 届かなかった（オフライン、DNS、接続の切断）。つながっているかを確かめてから、やり直してもらう
 * - unavailable: サーバーの失敗（5xx）か、書き込みが短い時間に多すぎて断られた（429、ADR 0017）。やり直せば通るかもしれない
 * - other: それ以外（400・403、応答の形の誤りなど）。やり直しても同じ答えが来る
 */
export type ApiErrorKind =
  | 'unauthorized'
  | 'notFound'
  | 'conflict'
  | 'limitReached'
  | 'offline'
  | 'unavailable'
  | 'other';

/**
 * 失敗を種類に分ける純粋な関数。状態コードで分ける。
 * 本文の code（ApiError.code）は、同じ状態コードでも直し方が違うときだけ見る（409 の limit_reached）
 */
export function describeApiError(error: unknown): ApiErrorKind {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'unauthorized';
    if (error.status === 404) return 'notFound';
    if (error.status === 409) return error.code === 'limit_reached' ? 'limitReached' : 'conflict';
    if (error.status === 429 || error.status >= 500) return 'unavailable';
    return 'other';
  }
  // fetch は、届かなかったとき（オフライン、DNS、接続の切断）に TypeError で失敗する
  if (error instanceof TypeError) return 'offline';
  return 'other';
}
