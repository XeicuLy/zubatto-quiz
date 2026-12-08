import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * API の Worker の要求の絞り込み（apps/api/src/http/throttle.ts、ADR 0017）の上限を確かめる。
 *
 * 上限の値は wrangler.jsonc の ratelimits にだけ書く。値を下げすぎても、どのテストも落ちず、本番の会場で回答者が入れなくなるだけなので、ここで止める。
 * env は ratelimits を引き継がないので、env.e2e にも同じ値を書く。ずれると、E2E が本番と違う上限で通ってしまう
 */

type RateLimit = { name: string; namespace_id: string; simple: { limit: number; period: number } };

const wrangler = readFileSync(new URL('../../../apps/api/wrangler.jsonc', import.meta.url), 'utf8');

/** wrangler.jsonc の ratelimits の配列を、書いてある順に読む（先頭の設定、env.e2e の順）。JSONC なので、配列の中の1行ずつの binding だけを取り出す */
const blocks: RateLimit[][] = [...wrangler.matchAll(/"ratelimits":\s*\[([\s\S]*?)\]/g)].map(([, body = '']) =>
  body
    .split('\n')
    .map((line) => line.trim().replace(/,$/, ''))
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as RateLimit),
);
const [production = [], e2e = []] = blocks;

const limitOf = (name: string) => production.find((binding) => binding.name === name)?.simple;

/** 1つの会場で同時に開く部屋の数（SC2）と、1部屋の回答者の数（SC1） */
const ROOMS = 5;
const PLAYERS_PER_ROOM = 50;
/** 1部屋のホスト用の接続の上限（apps/api/src/room/connections.ts の MAX_HOST_CONNECTIONS） */
const HOST_CONNECTIONS_PER_ROOM = 5;

describe('apps/api/wrangler.jsonc の ratelimits', () => {
  it('先頭の設定と env.e2e の2か所にあり、binding は throttle.ts が読む3つ', () => {
    expect(blocks).toHaveLength(2);
    expect(production.map(({ name }) => name).sort()).toEqual(['CONNECT_LIMITER', 'LOGIN_LIMITER', 'WRITE_LIMITER']);
  });

  it('env.e2e の上限は、本番と同じ', () => {
    const limits = (bindings: RateLimit[]) => bindings.map(({ name, simple }) => ({ name, simple }));
    expect(limits(e2e)).toEqual(limits(production));
  });

  it('namespace_id は binding ごとに別で、本番と env.e2e でも重ならない。同じ値だと数を分け合う', () => {
    const ids = blocks.flat().map((binding) => binding.namespace_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('部屋への接続は、1つの会場の NAT から全部屋の回答者とホストが入り、全員が1回つなぎ直しても通る（ADR 0017 の DD2）', () => {
    const everyone = ROOMS * (PLAYERS_PER_ROOM + HOST_CONNECTIONS_PER_ROOM);
    const connect = limitOf('CONNECT_LIMITER');

    // 一度に入る人数が1つの窓に入るよう、窓は長いほう（60秒）にする
    expect(connect?.period).toBe(60);
    expect(connect?.limit).toBeGreaterThanOrEqual(everyone * 2);
  });
});
