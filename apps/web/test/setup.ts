import '@testing-library/jest-dom/vitest';
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { clearAnnouncements } from '@/components/a11y/announce';
import { toastManager } from '@/components/ui/toast';

// globals を使わないので、Testing Library は描いたものを自動では片付けない。
// toast の manager はモジュールに1つなので、片付ける前に全部閉じ、消えるまでの timer を次のテストに残さない
afterEach(() => {
  act(() => {
    toastManager.close();
  });
  cleanup();
});

// 読み上げの文は画面の外の store にあるので、次のテストに持ち越さない
afterEach(() => {
  clearAnnouncements();
});

// jsdom は window.scrollTo を持たない。TanStack Router が画面を移るたびに呼ぶので、何もしない関数にする。
// 先頭で @vitest-environment node にしたテストには window がない
if (typeof window !== 'undefined') {
  window.scrollTo = () => {};
}

// jsdom は ResizeObserver を持たない（大きさを測らない）。管理画面がヘッダーと保存の帯の高さを測るので、何も知らせない形を置く。
// 大きさの変化を確かめるテストは、test/resize-observer.ts の stubResizeObserver で差し替える
if (typeof window !== 'undefined' && typeof window.ResizeObserver === 'undefined') {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// stubFakeApi（test/fake-api.ts）が差し替えた fetch を戻す
afterEach(() => {
  vi.unstubAllGlobals();
});

// TanStack Query の onlineManager はモジュールに1つなので、goOffline（test/fake-api.ts）のまま終わったテストの後もオンラインに戻す。
// window の online を聞くのは QueryClient が描かれているあいだだけなので、知らせではなく直接戻す
afterEach(() => {
  onlineManager.setOnline(true);
});
