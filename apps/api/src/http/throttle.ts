import type { HttpError } from '@zubatto-quiz/protocol';
import type { Context, Env as HonoEnv } from 'hono';
import { createMiddleware } from 'hono/factory';

import type { HostEnv } from '@/auth/require-host';
import { refuseConnection } from '@/room/connections';

import { SAFE_METHODS } from './guards';

// 要求の絞り込み。DO を呼ぶ前と D1 に書く前に、短い時間に多すぎる要求を断る（ADR 0017）。上限の値は wrangler.jsonc の ratelimits にだけ書く。
// 数は拠点ごとの概算で、上限よりかなり多く通ることがある。抑えるのは無料枠が尽きる速さで、1日の枠そのものは守れない

/** 数える部品の形。Workers の Rate Limiting binding（RateLimit）に合わせてあり、使えなくなったら同じ形の部品に差し替えられる */
export type RateLimiter = { limit(options: { key: string }): Promise<{ success: boolean }> };

/** cf-connecting-ip の無い要求（テストとローカルの開発）をまとめて数える鍵。本番では Cloudflare が必ず付けるが、無くても絞り込みを外さない */
const UNKNOWN_IP = 'unknown';

/** 要求を送った端末の IP。ログには出さない */
// cf-connecting-ip は、ブラウザが自分で付けると Cloudflare の入口が断るので偽れない。x-forwarded-for は偽の値がそのまま届くので使わない
const clientIp = (c: Context) => c.req.header('cf-connecting-ip') ?? UNKNOWN_IP;

const tooManyRequests = (c: Context) => c.json({ error: 'too_many_requests' } satisfies HttpError, 429);

/** limiter で数え、上限を超えたら refuse の応答で断る middleware を作る。key が undefined を返す要求は数えない */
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

/** ログインの開始（/api/auth/sign-in/*）を IP ごとに数える。まだ誰か分からないので、鍵にできるのは IP だけ */
export const throttleLogin = throttle({
  limiter: (env) => env.LOGIN_LIMITER,
  key: (c) => `login:${clientIp(c)}`,
  refuse: tooManyRequests,
});

/** 部屋への接続を IP ごとに数える。回答者は接続の前には名乗らないので、鍵にできるのは IP だけ。Cookie を読む前、DO を呼ぶ前に置く */
export const throttleConnections = throttle({
  limiter: (env) => env.CONNECT_LIMITER,
  key: (c) => `connect:${clientIp(c)}`,
  // HTTP の 429 で断ると、ブラウザには理由が見えない。受け入れてから閉じれば、端末は一時的な断りとしてつなぎ直せる
  refuse: () => refuseConnection('connection_limit'),
});

/** ホストの書き込みを、セッションの user.id ごとに数える。requireHost のあとに置く */
// IP より狭いので、同じ会場のほかのホストを巻き込まない。問題セットの保存は1回で D1 に最大約200行を書くので、書く前に断る
export const throttleHostWrites = throttle<HostEnv>({
  limiter: (env) => env.WRITE_LIMITER,
  key: (c) => (SAFE_METHODS.has(c.req.method) ? undefined : `write:${c.var.ownerId}`),
  refuse: tooManyRequests,
});
