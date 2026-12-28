import type { QueryClient } from '@tanstack/react-query';
import { redirect } from '@tanstack/react-router';

import type { HostSession } from '@/api/auth-client';
import { hostSessionQueryOptions } from '@/api/host-session';

/** ホストだけが開ける経路の beforeLoad。ログインしていなければ /login へ移す。返した host は、子の経路の context にも入る */
// 覚えた値は使わず、移るたびに確かめ直す。別のタブでログアウトしたあとに、管理画面の中を移れて、前に読んだ一覧が見えるのを防ぐ。
// これは画面を隠すだけで、守りは API の requireHost。ここを抜けても、問題セットも部屋も読めない。
// 読むのは queryClient.query で、非推奨の fetchQuery などは使わない（型検査も lint も気づかない）。
// query は fetchQuery と同じく、options に retry がなければやり直さない
export async function requireHost({ context }: { context: { queryClient: QueryClient } }): Promise<{
  host: HostSession;
}> {
  const host = await context.queryClient.query(hostSessionQueryOptions);
  if (!host) {
    throw redirect({ to: '/login' });
  }
  return { host };
}
