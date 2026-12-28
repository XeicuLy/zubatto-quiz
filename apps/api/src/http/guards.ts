import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';

// API の全体の守り。index.ts で、どのルートよりも先に app.use(...apiGuards) で登録する。
// ルートごとに書くと、ルートを足したときの付け忘れが黙って通るので、ここにまとめる（test/route-guards.test.ts が全部のルートを確かめる）。
// Go 版にも同じ約束を求めるので、403・413 と本文の上限は openapi.json にも書く（packages/protocol の openapi.ts）

/** 要求の Origin が、要求の URL のオリジン（画面の Worker のオリジン）と同じか */
export const isSameOrigin = (c: Context): boolean => c.req.header('origin') === new URL(c.req.url).origin;

const KiB = 1024;

/** 問題セットの本文の上限。正当な最大（問題50問・各項目が最長）は約140 KB なので、余裕を持たせる */
const QUESTION_SET_BODY_LIMIT = 256 * KiB;

/** ほかの経路の本文の上限。画面が送る本文は数百バイトまで */
// ログインの前に届く /api/auth/* も、Better Auth が本文を検査する前に止める。
// 上限のない配列（scopes）があり、大きな本文で CPU とメモリを使わせられるため
const DEFAULT_BODY_LIMIT = 4 * KiB;

/** 経路の本文の上限（バイト）。openapi.json の x-body-limit-bytes と同じ値にする（test/route-guards.test.ts） */
export function maxBodyBytes(path: string): number {
  return path === '/api/question-sets' || path.startsWith('/api/question-sets/')
    ? QUESTION_SET_BODY_LIMIT
    : DEFAULT_BODY_LIMIT;
}

/** API の全応答に、型の推測とキャッシュを止めるヘッダーを付ける。静的ファイルの応答には apps/web の public/_headers が付ける */
const responseHeaders = createMiddleware(async (c, next) => {
  await next();
  // WebSocket の握手の応答は DO が作ったもので、作り直すと WebSocket が外れるので触らない
  if (c.res.status === 101) {
    return;
  }
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Cache-Control', 'no-store');
});

/** 状態を変えない方法。Origin を確かめず、ホストの書き込みの絞り込み（throttle.ts）でも数えない */
export const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** 状態を変える要求は、Origin が画面のオリジンと同じでなければ 403 で断る。Origin のない要求も断る */
// csrf() はフォームの形の本文しか見ないので、JSON の書き込みはここが守る。
// /api/auth/* にもかけ、Better Auth 自身の確認だけに頼らない。GitHub から戻る要求と WebSocket の入口は GET なので当たらず、
// WebSocket の Origin は routes/ws.ts が確かめる
const requireSameOriginWrites = createMiddleware(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method) && !isSameOrigin(c)) {
    // csrf() と同じテキストにする。JSON の forbidden は「管理者でない」の意味に取っておく
    return c.text('Forbidden', 403);
  }
  await next();
});

const questionSetBodyLimit = bodyLimit({ maxSize: QUESTION_SET_BODY_LIMIT });
const defaultBodyLimit = bodyLimit({ maxSize: DEFAULT_BODY_LIMIT });

/** 本文が経路の上限（maxBodyBytes）を超えたら、413 で断る。Content-Length のない本文も、読みながら数える */
// zod も Better Auth も本文を丸ごと読んでから検査するので、その前に止める。gzip の本文は展開せず、届いたバイト数を数える
const limitBody = createMiddleware(async (c, next) =>
  maxBodyBytes(c.req.path) === QUESTION_SET_BODY_LIMIT ? questionSetBodyLimit(c, next) : defaultBodyLimit(c, next),
);

/** 登録する順。ヘッダーをいちばん外に、本文を読む前に Origin を確かめる */
export const apiGuards = [responseHeaders, requireSameOriginWrites, limitBody] as const;
