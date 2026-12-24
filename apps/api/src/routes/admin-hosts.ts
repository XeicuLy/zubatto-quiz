import { addHostRequestSchema, type Host, type HttpError, type ListHostsResponse } from '@zubatto-quiz/protocol';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';

import { requireAdmin } from '@/auth/require-admin';
import { requireHost, type HostEnv } from '@/auth/require-host';
import { createDb } from '@/db';
import { lookupGithubUser } from '@/github/lookup-user';
import { addHost, listHosts, removeHost, type HostRow, type RemovedRoom } from '@/hosts/repository';
import { throttleHostWrites } from '@/http/throttle';

import { jsonBody, notFound } from './common';

/** 許可リストの githubUserId の形。GitHub の数値の ID を10進の文字列にしたもの */
const GITHUB_USER_ID = /^[0-9]+$/;

const toHost = <Row extends HostRow>({ createdAt, ...row }: Row) => ({ ...row, createdAt: createdAt.toISOString() });

/**
 * 外したホストの部屋の DO を並べて呼び、開いたままの進行の接続を閉じる（所見 Z5）。1つが失敗しても、ほかは閉じる。
 * 届かなかった呼び出しは Workers のランタイムが送り直すので、ここでは送り直さない（2026-12-25 に確かめた）。
 * それでも失敗した部屋は、外すことそのものは済んでいるので応答を変えず、数だけをログに残す
 */
async function closeHostConnections(namespace: Env['ROOM'], rooms: readonly RemovedRoom[]): Promise<void> {
  // async の中で呼ぶので、idFromString が投げても、その部屋だけの失敗（rejected）になる
  const results = await Promise.allSettled(
    rooms.map(async ({ id, ownerId }) => namespace.get(namespace.idFromString(id)).closeHostConnections(ownerId)),
  );
  const failed = results.filter((result) => result.status === 'rejected').length;
  if (failed > 0) {
    console.error({ event: 'host_connections_not_closed', rooms: failed });
  }
}

/**
 * 管理者がホストを足し・外す HTTP API（ADR 0013）。index.ts で /api/admin/hosts に置く。要求と応答の形は protocol の http/hosts.ts にある。
 *
 * csrf() はヘッダーだけで決まるので先に置き、requireHost（セッションと許可リスト）、requireAdmin（管理者の印）の順に通す。
 * 管理者の付け外しと、管理者のホストを外すことは、画面からはできない（runbook のコマンドだけ）。
 * GitHub の名前も ID もログに出さない
 */
export const adminHostRoutes = new Hono<HostEnv>()
  .use(csrf(), requireHost, requireAdmin, throttleHostWrites)
  .get('/', async (c) => {
    const hosts = await listHosts(createDb(c.env.DB), c.get('ownerId'));
    return c.json({ hosts: hosts.map(toHost) } satisfies ListHostsResponse);
  })
  .post('/', jsonBody(addHostRequestSchema), async (c) => {
    const found = await lookupGithubUser(c.req.valid('json').login);
    if (found.kind === 'notFound') {
      return c.json(notFound, 404);
    }
    if (found.kind === 'unavailable') {
      return c.json({ error: 'github_unavailable' } satisfies HttpError, 502);
    }
    // 名前は変えられるので照らすのには使わず、足したときの名前をメモに残すだけにする
    const added = await addHost(createDb(c.env.DB), { githubUserId: found.githubUserId, note: found.login });
    if (!added) {
      return c.json({ error: 'already_exists' } satisfies HttpError, 409);
    }
    return c.json(toHost(added) satisfies Host, 201);
  })
  .delete('/:githubUserId', async (c) => {
    const githubUserId = c.req.param('githubUserId');
    // 許可リストの ID は GitHub の数値の ID だけ。形の違う値は D1 に問い合わせず、許可リストにない ID と同じ 404 にする（所見 A11、openapi.json の pattern）
    if (!GITHUB_USER_ID.test(githubUserId)) {
      return c.json(notFound, 404);
    }
    const result = await removeHost(createDb(c.env.DB), githubUserId);
    if (result.kind === 'notFound') {
      return c.json(notFound, 404);
    }
    if (result.kind === 'admin') {
      return c.json({ error: 'admin_host' } satisfies HttpError, 409);
    }
    // D1 から消したあとに閉じる。先に閉じると、外し終わるまでの間につなぎ直せる。
    // 部屋の行はもう無くやり直せないので、管理者がタブを閉じて要求が切れても、waitUntil で最後まで呼ぶ
    const closing = closeHostConnections(c.env.ROOM, result.rooms);
    c.executionCtx.waitUntil(closing);
    await closing;
    return c.body(null, 204);
  });
