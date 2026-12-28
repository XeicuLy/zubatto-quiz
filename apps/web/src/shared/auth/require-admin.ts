import type { QueryClient } from '@tanstack/react-query';
import { redirect } from '@tanstack/react-router';

import { meQueryOptions } from '@/api/me';
import { describeApiError } from '@/shared/feedback/api-error';

/** 管理者だけが開ける経路の beforeLoad。管理者でなければ /admin へ、ログインが切れていたら /login へ移す */
// /admin の下に置くので、親の requireHost が先に通っている。覚えた値は使わず、移るたびに読み直す（理由は requireHost と同じ）。
// これは画面を隠すだけで、守りは API の requireAdmin。ここを抜けても、一覧も追加も外すも 403 で断られる
export async function requireAdmin({ context }: { context: { queryClient: QueryClient } }): Promise<void> {
  const me = await context.queryClient.query(meQueryOptions).catch((error: unknown) => {
    if (describeApiError(error) === 'unauthorized') {
      throw redirect({ to: '/login' });
    }
    throw error;
  });
  if (!me.isAdmin) {
    throw redirect({ to: '/admin' });
  }
}
