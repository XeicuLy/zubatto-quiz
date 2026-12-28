import { env } from 'cloudflare:workers';

import type { RateLimiter } from '@/http/throttle';
import app from '@/index';

import { ORIGIN } from './host-request';

/** 決めた回数まで通し、そのあとは断る偽の limiter。鍵ごとに数え、渡された鍵を keys に残す */
// 本物の binding は時計に合わせた窓で数え、窓の境目をまたぐと数が戻るので、ちょうどの回数で断ることは偽物で確かめる
export function fakeLimiter(limit: number) {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  const limiter: RateLimiter = {
    limit: async ({ key }) => {
      keys.push(key);
      const count = counts.get(key) ?? 0;
      if (count >= limit) {
        return { success: false };
      }
      counts.set(key, count + 1);
      return { success: true };
    },
  };
  return { limiter, keys };
}

/** binding の一部を差し替えて、API へ要求を送る。path は /api のあとに続ける */
// exports.default.fetch は env を差し替えられないので、app.fetch に env を渡す
export const fetchWithBindings = (overrides: Partial<Env>, path: string, init?: RequestInit) =>
  app.fetch(new Request(`${ORIGIN}/api${path}`, init), { ...env, ...overrides });
