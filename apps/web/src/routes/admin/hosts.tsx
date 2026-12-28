import { createFileRoute } from '@tanstack/react-router';

import { hostsQueryOptions } from '@/api/hosts';
import { HostsPage } from '@/features/hosts/HostsPage';
import { pageTitle } from '@/lib/page-title';
import { requireAdmin } from '@/shared/auth/require-admin';

/** ホストの管理。管理者だけが開け、管理者でなければ問題セットの一覧へ移す */
export const Route = createFileRoute('/admin/hosts')({
  head: () => pageTitle('ホストの管理'),
  beforeLoad: requireAdmin,
  // 先に読んでおく。失敗は捨てる。ログインが切れた（401）などは、エラーの画面ではなく一覧の場所で知らせる
  loader: async ({ context }) => {
    await context.queryClient.query(hostsQueryOptions).catch(() => undefined);
  },
  component: HostsPage,
});
