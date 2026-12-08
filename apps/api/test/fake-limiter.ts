import { env } from 'cloudflare:workers';

import type { RateLimiter } from '@/http/throttle';
import app from '@/index';

import { ORIGIN } from './host-request';

/**
 * 決めた回数まで通し、そのあとは断る偽の limiter。鍵ごとに数え、渡された鍵を順に残す。
 * 本物の binding は、本番では拠点ごとの概算で、ローカル（miniflare）では時計に合わせた窓で厳密に数える。
 * 窓の境目をまたぐと数が戻るので、ちょうどの回数で断ることは偽物で確かめる（ADR 0017）
 */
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

/**
 * API の Worker へ、binding の一部を差し替えて、画面の Worker から転送されたのと同じ形で要求を送る。path は /api のあとに続ける。
 * exports.default.fetch は env を差し替えられないので、app.fetch に env を渡す
 */
export const fetchWithBindings = (overrides: Partial<Env>, path: string, init?: RequestInit) =>
  app.fetch(new Request(`${ORIGIN}/api${path}`, init), { ...env, ...overrides });
