import { createRootRouteWithContext, HeadContent, Outlet } from '@tanstack/react-router';

import { Announcer } from '@/components/a11y/Announcer';
import { Toaster } from '@/components/ui/toast';
import { pageTitle } from '@/lib/page-title';
import type { RouterContext } from '@/router';

export const Route = createRootRouteWithContext<RouterContext>()({
  // 子のルートが head でタイトルを付ければ、そちらが勝つ。どの画面も付けるので、これが出るのは 404 の画面だけ
  // （知らない URL と、部屋の経路が形の違う ID を notFound() で止めたとき）
  head: () => pageTitle('ページが見つかりません'),
  component: RootLayout,
});

// HeadContent は <title> を描き、React 19 がそれを <head> の、index.html の <title> より前へ移す。index.html の方は JS が動く前の代わり。
// 読み上げ領域（Announcer）と toast（Toaster）は、画面が替わっても作り直さないよう、経路の外側に1つずつ置く
function RootLayout() {
  return (
    <>
      <HeadContent />
      <Outlet />
      <Announcer />
      <Toaster />
    </>
  );
}
