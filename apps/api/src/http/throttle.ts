import type { HttpError } from '@zubatto-quiz/protocol';
import type { Context, Env as HonoEnv } from 'hono';
import { createMiddleware } from 'hono/factory';

import type { HostEnv } from '@/auth/require-host';
import { refuseConnection } from '@/room/connections';

import { SAFE_METHODS } from './guards';

/**
 * 要求の絞り込み（ADR 0017 の G1・K1）。DO を呼ぶ前と D1 に書く前に、短い時間に多すぎる要求を断る。
 *
 * 数えるのは Workers の Rate Limiting binding で、上限の値は wrangler.jsonc の ratelimits にだけ書く。
 * 本番の数は拠点ごとの概算で、上限よりかなり多く通ることがある（#342）。抑えるのは枠が尽きる速さで、1日の枠そのものではない。
 * 断った要求も Workers の1リクエストに数えられるので、Workers の枠は守れない（受け入れたリスク、docs/security/threat-model.md）
 */

/**
 * 数える部品の形。Rate Limiting binding（RateLimit）はこの形に合う。
 * binding が使えなくなったら、isolate の中で数える部品を同じ形で作って差し替える（ADR 0017。今は作らない）
 */
export type RateLimiter = { limit(options: { key: string }): Promise<{ success: boolean }> };

/** cf-connecting-ip の無い要求（テストとローカルの開発）をまとめて数える鍵。本番では Cloudflare が必ず付けるが、無くても絞り込みを外さない */
const UNKNOWN_IP = 'unknown';

/**
 * 要求を送った端末の IP。cf-connecting-ip だけを読む。ブラウザが自分で付けると Cloudflare の入口が断るので偽れないが、
 * x-forwarded-for は偽の値がそのまま届くので使わない（#342）。鍵の IP はログに出さない（S3 と同じ扱い）
 */
const clientIp = (c: Context) => c.req.header('cf-connecting-ip') ?? UNKNOWN_IP;

const tooManyRequests = (c: Context) => c.json({ error: 'too_many_requests' } satisfies HttpError, 429);

/**
 * limiter で数え、上限を超えたら refuse の応答で断る middleware を作る。
 * key が undefined を返す要求は数えない。limiter は要求のたびに env から読むので、テストでは env を差し替えて偽物を渡せる
 */
function throttle<E extends HonoEnv & { Bindings: Env }>(options: {
  limiter: (env: Env) => RateLimiter;
  key: (c: Context<E>) => string | undefined;
  refuse: (c: Context<E>) => Response;
}) {
  return createMiddleware<E>(async (c, next) => {
    const key = options.key(c);
    if (key !== undefined && !(await options.limiter(c.env).limit({ key })).success) {
      return options.refuse(c);
    }
    await next();
  });
}

/**
 * ログインの開始（/api/auth/sign-in/*）を IP ごとに数える。ログインの前なので、鍵にできるのは IP だけ。
 * Better Auth の rateLimit は disableIpTracking のもとでは効かないので、ここで数える（ADR 0016・0017）
 */
export const throttleLogin = throttle({
  limiter: (env) => env.LOGIN_LIMITER,
  key: (c) => `login:${clientIp(c)}`,
  refuse: tooManyRequests,
});

/**
 * 部屋への接続（/ws/host・/ws/play）を IP ごとに数える。回答者は Cookie を持たず、接続の前には名乗らないので、鍵にできるのは IP だけ。
 * routes/ws.ts で、Origin と Upgrade を確かめたあと、Cookie を読む前（DO を呼ぶ前）に置く。
 * HTTP の 429 で断るとブラウザには理由のない 1006 にしか見えないので、受け入れてから connection_limit で閉じる。
 * 端末は connection_limit を一時的な断りとして、間を空けてつなぎ直す（ADR 0004）
 */
export const throttleConnections = throttle({
  limiter: (env) => env.CONNECT_LIMITER,
  key: (c) => `connect:${clientIp(c)}`,
  refuse: () => refuseConnection('connection_limit'),
});

/**
 * ホストの書き込み（GET・HEAD でない要求）を、セッションの user.id ごとに数える。requireHost のあとに置く。
 * IP より狭いので、同じ会場のほかのホストを巻き込まない。問題セットの保存は1回で D1 に最大約200行を書くので、D1 に書く前に断る
 */
export const throttleHostWrites = throttle<HostEnv>({
  limiter: (env) => env.WRITE_LIMITER,
  key: (c) => (SAFE_METHODS.has(c.req.method) ? undefined : `write:${c.var.ownerId}`),
  refuse: tooManyRequests,
});
