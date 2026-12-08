import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';

/**
 * API の全体の守り（ADR 0017 の H1）。index.ts で、どのルートよりも先に app.use(...apiGuards) で登録する。
 *
 * 守りをルートごとに書くと、ルートを足したときの付け忘れが黙って通るので、ここに1か所にまとめる。
 * すべての非 GET のルートにかかっていることと、ルートより先に登録されていることは、test/route-guards.test.ts が app.routes をたどって確かめる。
 * Go 版（ADR 0008）にも同じ約束を求めるので、403・413 と本文の上限は openapi.json にも書く（packages/protocol の openapi.ts）
 */

/** 要求の Origin が、要求の URL のオリジン（画面の Worker のオリジン）と同じかを返す。WebSocket の入口（routes/ws.ts）も同じ比べ方を使う */
export const isSameOrigin = (c: Context): boolean => c.req.header('origin') === new URL(c.req.url).origin;

const KiB = 1024;

/** 問題セットの本文の上限。正当な最大（問題50問・各項目が最長）は約140 KB なので、余裕を持たせる */
const QUESTION_SET_BODY_LIMIT = 256 * KiB;

/**
 * ほかの経路の本文の上限。画面が送る本文は数百バイトまで（ログインの開始、{ login }、{ questionSetId }）。
 * ログインの前に届く /api/auth/* は、Better Auth が本文を検査する前に大きさで止める。上限のない配列（scopes）の検査は、不正な要素の数だけ CPU とメモリを使う
 */
const DEFAULT_BODY_LIMIT = 4 * KiB;

/** 経路の本文の上限（バイト）。openapi.json の x-body-limit-bytes と同じ値にする（test/route-guards.test.ts） */
export function maxBodyBytes(path: string): number {
  return path === '/api/question-sets' || path.startsWith('/api/question-sets/')
    ? QUESTION_SET_BODY_LIMIT
    : DEFAULT_BODY_LIMIT;
}

/**
 * API の全応答に、型の推測とキャッシュを止めるヘッダーを付ける。いちばん外に置くので、守りが断った 403・413 と、ない経路の 404 にも付く。
 * 静的ファイルの応答には public/_headers が付ける（apps/web）。そちらは Worker の応答には効かない。
 * WebSocket の握手の 101 は DO が作った応答で、作り直すと WebSocket が外れるので触らない
 */
const responseHeaders = createMiddleware(async (c, next) => {
  await next();
  if (c.res.status === 101) {
    return;
  }
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Cache-Control', 'no-store');
});

/** Origin を確かめない方法。状態を変えないので、別のオリジンから読まれても書き換えは起きない。ホストの書き込みの絞り込み（throttle.ts）も数えない */
export const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * GET・HEAD でない要求は、Origin が要求の URL のオリジンと同じでなければ 403 で断る。Origin のない要求も断る。
 *
 * csrf() はフォームの形の本文しか見ないので、JSON の書き込みはここが守る（所見 A13）。ブラウザは非 GET の fetch に必ず Origin を付ける。
 * /api/auth/* にもかける。非 GET はどれも画面から送る（ログインの開始とログアウト）ので、Better Auth 自身の確認が見る条件に頼らずに済む。
 * GitHub からの callback は GET なので当たらない。WebSocket の入口も GET で、routes/ws.ts が Origin を確かめる。
 * 本文は csrf() の 403 と同じテキストにする。JSON の forbidden は「管理者でない」の意味に取っておく（ADR 0014）
 */
const requireSameOriginWrites = createMiddleware(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method) && !isSameOrigin(c)) {
    return c.text('Forbidden', 403);
  }
  await next();
});

const questionSetBodyLimit = bodyLimit({ maxSize: QUESTION_SET_BODY_LIMIT });
const defaultBodyLimit = bodyLimit({ maxSize: DEFAULT_BODY_LIMIT });

/**
 * 本文を経路の上限（maxBodyBytes）までにし、超えたら Hono のテキストの 413 で断る。zod も Better Auth も、本文を丸ごと読んでから検査するので、その前に止める。
 * Content-Length のない本文も、読みながら数えて止める。gzip の本文は展開しないので、数えるのは届いたバイト数
 */
const limitBody = createMiddleware(async (c, next) =>
  maxBodyBytes(c.req.path) === QUESTION_SET_BODY_LIMIT ? questionSetBodyLimit(c, next) : defaultBodyLimit(c, next),
);

/** 登録する順。ヘッダーをいちばん外に、本文を読む前に Origin を確かめる */
export const apiGuards = [responseHeaders, requireSameOriginWrites, limitBody] as const;
