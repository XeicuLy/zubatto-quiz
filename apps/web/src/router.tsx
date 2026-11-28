import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, type RouterHistory } from '@tanstack/react-router';

import { pickUpDroppedFocusAfterNavigation } from './components/a11y/focus';
import { ErrorScreen } from './components/error-screen';
import { NotFoundScreen } from './components/not-found-screen';
import type { RoomSocket } from './realtime/client';
import { routeTree } from './routeTree.gen';
import { createSoundPlayer, type SoundPlayer } from './shared/sound/sound-player';

export interface RouterContext {
  queryClient: QueryClient;
  /** 部屋の WebSocket を開く。省くと本物の WebSocket を使う。テストでは偽のサーバー（test/fake-room-server.ts）を渡す */
  createRoomSocket?: (url: string) => RoomSocket;
  /** 効果音（F18）。端末で1つだけ作り、ホストと回答者の画面で使う */
  sound: SoundPlayer;
}

interface AppRouterOptions {
  history?: RouterHistory;
  createRoomSocket?: (url: string) => RoomSocket;
  /** 省くと新しく作る。jsdom には Web Audio がないので、テストでは鳴らない */
  sound?: SoundPlayer;
}

/**
 * 画面の router を作る。テストでは history に createMemoryHistory を渡して、開く経路を決める。
 * ルートの loader からも TanStack Query を使えるよう、QueryClient を router の context に入れる。
 */
export function createAppRouter({ history, createRoomSocket, sound = createSoundPlayer() }: AppRouterOptions = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      // 既定の 'online' だと、オフラインで押した操作は誤りも出ずに止まり、つながったときに勝手に送られる（#332）。
      // 部屋を作る・消す・外すが、押した覚えのない時に通って画面が変わらないよう、オフラインでもすぐ送って失敗させ、ActionError に出す。
      // 問い合わせ（queries）は既定のまま止めて待ち、つながったら読み直す
      mutations: { networkMode: 'always' },
    },
  });

  const router = createRouter({
    routeTree,
    history,
    context: { queryClient, createRoomSocket, sound },
    // 既定の画面は英語なので、日本語の画面に替える（SC3）
    defaultNotFoundComponent: NotFoundScreen,
    defaultErrorComponent: ErrorScreen,
    Wrap: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  // 移った先の画面を描き終えたら、落ちたフォーカスを見出しで拾う。onRendered は新しい画面の commit のあとに来る。
  // 開いたばかり（fromLocation がない）はフォーカスを動かさない。検索の値だけが変わったときも、同じ画面なので動かさない
  router.subscribe('onRendered', ({ fromLocation, pathChanged }) => {
    if (fromLocation !== undefined && pathChanged) {
      pickUpDroppedFocusAfterNavigation();
    }
  });
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }

  /** navigate の state で、移った先の画面へ渡すもの。history に残るので、再読み込みしても読める */
  interface HistoryState {
    /** 新しい問題セットを初めて保存して編集画面へ移ったとき、移った先の「保存する」にフォーカスする（#290） */
    focusSave?: boolean;
  }
}
