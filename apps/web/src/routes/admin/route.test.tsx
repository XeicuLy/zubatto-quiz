import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { QuestionSetDetail } from '@zubatto-quiz/protocol';
import { describe, expect, it } from 'vitest';

import { createAppRouter } from '@/router';

import { stubFakeApi } from '../../../test/fake-api';
import { stubResizeObserver } from '../../../test/resize-observer';

async function openAt(path: string) {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  render(<RouterProvider router={router} />);
  await act(() => router.load());
  return router;
}

const SET: QuestionSetDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '2026 内輪クイズ',
  questions: [{ text: '部長の十八番は？', choices: ['演歌', 'アニソン'], correctIndex: 1, limitMs: 10_000 }],
};

describe('管理画面のタイトル', () => {
  it.each([
    ['/admin', '問題セット | ズバクイ'],
    [`/admin/sets/${SET.id}`, '問題セットの編集 | ズバクイ'],
  ])('%s を開くと、タイトル「%s」を出す。問題セットの名前は入れない', async (path, title) => {
    stubFakeApi({ hostName: 'XeicuLy', questionSetDetails: [SET] });

    await openAt(path);

    await waitFor(() => expect(document.title).toBe(title));
  });
});

describe('管理画面のログインの確認（S1）', () => {
  it.each(['/admin', '/admin/sets/11111111-1111-4111-8111-111111111111'])(
    'ログインしていないと、%s を開いてもログイン画面へ移り、問題セットを読みにいかない',
    async (path) => {
      const api = stubFakeApi({ hostName: null });

      const router = await openAt(path);

      expect(router.state.location.pathname).toBe('/login');
      expect(await screen.findByRole('button', { name: 'GitHub でログイン' })).toBeInTheDocument();
      expect(api.received.filter((r) => r.path.startsWith('/api/question-sets'))).toEqual([]);
    },
  );

  it('別のタブでのログアウトなどでセッションが切れたあとは、管理画面の中を移るときにログイン画面へ移す', async () => {
    const api = stubFakeApi({ hostName: 'XeicuLy' });
    const router = await openAt('/admin');
    expect(await screen.findByRole('banner')).toHaveTextContent('XeicuLy');

    api.expireSession();
    await act(() =>
      router.navigate({ to: '/admin/sets/$setId', params: { setId: '11111111-1111-4111-8111-111111111111' } }),
    );

    expect(router.state.location.pathname).toBe('/login');
  });

  it('ログインしていれば、ホストの名前とログアウトのボタンを出す', async () => {
    stubFakeApi({ hostName: 'XeicuLy' });

    await openAt('/admin');

    expect(await screen.findByRole('banner')).toHaveTextContent('XeicuLy');
    expect(screen.getByRole('button', { name: 'ログアウト' })).toBeInTheDocument();
  });

  it('上の帯の高さを測り、toast をその下に出すのに使う。離れたら外す', async () => {
    stubFakeApi({ hostName: 'XeicuLy' });
    const resizes = stubResizeObserver();
    const router = await openAt('/admin');
    const banner = await screen.findByRole('banner');
    const root = document.documentElement;

    // 帯は、管理者のリンクの段や、狭い幅での折り返しで高さが変わるので、決め打ちせず測った値を使う
    expect(resizes.watched()).toContain(banner);
    act(() => resizes.resize(banner, 96));
    expect(root.style.getPropertyValue('--header-height')).toBe('96px');

    await act(() => router.navigate({ to: '/guide' }));
    expect(root.style.getPropertyValue('--header-height')).toBe('');
  });

  it('上の帯のロゴは入口へのリンクで、帯から使い方へも行ける', async () => {
    stubFakeApi({ hostName: 'XeicuLy' });

    await openAt('/admin');

    const banner = await screen.findByRole('banner');
    expect(within(banner).getByRole('link', { name: 'ズバクイ' })).toHaveAttribute('href', '/');
    const nav = within(banner).getByRole('navigation', { name: '管理画面' });
    expect(within(nav).getByRole('link', { name: '使い方' })).toHaveAttribute('href', '/guide');
  });

  it('ログアウトすると、ログイン画面へ移り、もう管理画面を開けない', async () => {
    const api = stubFakeApi({ hostName: 'XeicuLy' });
    const router = await openAt('/admin');

    fireEvent.click(await screen.findByRole('button', { name: 'ログアウト' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(api.requestsTo('POST', '/api/auth/sign-out')).toHaveLength(1);

    // 前のセッションを覚えたままだと、ここで管理画面が開いてしまう
    await act(() => router.navigate({ to: '/admin' }));
    expect(router.state.location.pathname).toBe('/login');
  });

  // ログアウトのあいだボタンを disabled 属性にすると、フォーカスが body へ落ち、失敗しても戻らない（#331）
  it('ログアウトしているあいだは、押したボタンにフォーカスを残したまま、もう押せない', async () => {
    const api = stubFakeApi({ hostName: 'XeicuLy' });
    const { release } = api.hold('POST', '/api/auth/sign-out');
    const router = await openAt('/admin');
    const button = await screen.findByRole('button', { name: 'ログアウト' });
    button.focus();

    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
    // jsdom は disabled 属性になってもフォーカスを外さないので、上で disabled 属性でないことも確かめている
    expect(button).toHaveFocus();
    // 文字のリンクに見せる素の button なので、取り消す既定の動きはない。押されても logout が何もしない
    fireEvent.click(button);

    await act(async () => release());
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    // 件数は結果が出たあとに読む。偽の API は要求の本文を読んでから記録するので、押した直後に読むと2本目を数え損ねる。
    // hold は止める前に記録するので、ここまでに送っていれば必ず数えられる
    expect(api.requestsTo('POST', '/api/auth/sign-out')).toHaveLength(1);
  });
});
