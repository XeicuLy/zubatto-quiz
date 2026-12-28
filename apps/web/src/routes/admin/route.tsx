import { createFileRoute } from '@tanstack/react-router';

import { AdminLayout } from '@/features/admin/AdminLayout';
import { pageTitle } from '@/lib/page-title';
import { requireHost } from '@/shared/auth/require-host';

/** ホストの管理画面。/admin の下の経路は、子の loader が動く前に、すべてここでログインを確かめる */
export const Route = createFileRoute('/admin')({
  head: () => pageTitle('問題セット'),
  beforeLoad: requireHost,
  component: AdminRoute,
});

function AdminRoute() {
  return <AdminLayout host={Route.useRouteContext().host} />;
}
