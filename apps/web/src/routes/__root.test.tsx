import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { ErrorScreen } from '@/components/error-screen';
import { createAppRouter } from '@/router';

import { stubFakeApi } from '../../test/fake-api';
import { FakeRoomServer } from '../../test/fake-room-server';
import { liveRegion } from '../../test/live-region';

async function renderAt(path: string) {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });
  render(<RouterProvider router={router} />);
  await router.load();
  return router;
}

describe('画面の経路', () => {
  // ログインしていない人として開く。/admin と進行画面はログイン画面へ移り、そこの見出しを出す
  beforeEach(() => {
    stubFakeApi({ hostName: null });
  });

  // タイトルに部屋の ID や名前を入れない（S3）
  it.each([
    ['/', 'ズバクイ', 'はじめに | ズバクイ'],
    ['/guide', '使い方', '使い方 | ズバクイ'],
    ['/admin', 'ホストの管理画面', 'ログイン | ズバクイ'],
    [`/rooms/${'a'.repeat(64)}/host`, 'ホストの管理画面', 'ログイン | ズバクイ'],
    [`/r/${'a'.repeat(64)}`, 'ズバッとクイズ', 'クイズに参加 | ズバクイ'],
  ])('%s を開くと、見出し「%s」とタイトル「%s」を出す', async (path, heading, title) => {
    await renderAt(path);

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(title));
  });

  it('トップから、使い方のページへ進める', async () => {
    await renderAt('/');

    expect(await screen.findByRole('link', { name: '使い方を見る' })).toHaveAttribute('href', '/guide');
  });

  // 部屋の経路は、形の違う ID を beforeLoad の notFound() で止める。経路には合っているので、その経路のタイトルを出さない
  it.each(['/no-such-page', '/r/abc', '/rooms/abc/host'])(
    '%s を開くと、日本語で「ページが見つかりません」と出し、タイトルもそれにする（SC3）',
    async (path) => {
      await renderAt(path);

      expect(await screen.findByRole('heading', { level: 1, name: 'ページが見つかりません' })).toBeInTheDocument();
      await waitFor(() => expect(document.title).toBe('ページが見つかりません | ズバクイ'));
    },
  );

  it('画面を移ると、タイトルも移った先の画面の名前に替わる', async () => {
    const router = await renderAt('/');
    await waitFor(() => expect(document.title).toBe('はじめに | ズバクイ'));

    await act(() => router.navigate({ to: '/login' }));

    await waitFor(() => expect(document.title).toBe('ログイン | ズバクイ'));
  });

  it('画面の描画でエラーが起きると、日本語で「エラーが起きました」と出す（SC3）', () => {
    render(<ErrorScreen />);

    expect(screen.getByRole('heading', { level: 1, name: 'エラーが起きました' })).toBeInTheDocument();
  });
});

describe('画面を移ったあとのフォーカスと読み上げ（#334）', () => {
  const QUIZ = {
    id: '11111111-1111-4111-8111-111111111111',
    title: '2026 内輪クイズ',
    questions: [{ text: '部長の十八番は？', choices: ['演歌', 'アニソン'], correctIndex: 1, limitMs: 10_000 }],
  };

  async function openAt(path: string) {
    const server = new FakeRoomServer();
    const router = createAppRouter({
      history: createMemoryHistory({ initialEntries: [path] }),
      createRoomSocket: server.createSocket,
    });
    render(<RouterProvider router={router} />);
    await act(() => router.load());
    return { router, server };
  }

  /** 押す前に、キーボードで押すときと同じくフォーカスを当てる。jsdom は押しただけではフォーカスを移さない */
  function press(element: HTMLElement) {
    element.focus();
    fireEvent.click(element);
  }

  const isBody = () => document.activeElement === document.body;

  it('開いたばかりの画面では、フォーカスを動かさない', async () => {
    stubFakeApi({ questionSetDetails: [QUIZ] });
    await openAt('/admin');

    await screen.findByRole('heading', { level: 1, name: '問題セット' });
    expect(isBody()).toBe(true);
  });

  it('一覧から作成の画面へ移ったら、押したリンクと一緒に消えたフォーカスを、移った先の見出しで拾う', async () => {
    stubFakeApi({ questionSetDetails: [QUIZ] });
    await openAt('/admin');

    press(await screen.findByRole('link', { name: '問題セットを作る' }));

    const heading = await screen.findByRole('heading', { level: 1, name: '問題セットを作る' });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('編集の画面を「保存せずに離れる」で離れたら、一覧の見出しで拾う', async () => {
    stubFakeApi({ questionSetDetails: [QUIZ] });
    await openAt(`/admin/sets/${QUIZ.id}`);
    fireEvent.change(await screen.findByLabelText('問題セットの名前'), { target: { value: '書きかけ' } });

    press(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));
    press(await screen.findByRole('button', { name: '保存せずに離れる' }));

    const heading = await screen.findByRole('heading', { level: 1, name: '問題セット' });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('上の帯のリンクで移ったときは、帯に残ったリンクからフォーカスを奪わない', async () => {
    stubFakeApi({ questionSetDetails: [QUIZ], isAdmin: true });
    await openAt('/admin');

    const link = await screen.findByRole('link', { name: 'ホストの管理' });
    press(link);

    await screen.findByRole('heading', { level: 1, name: 'ホストの管理' });
    expect(link).toHaveFocus();
  });

  it('「部屋を作る」で移ったら、つないでいるあいだの文で拾い、待機の画面に替わったらその見出しで拾う', async () => {
    stubFakeApi({ questionSetDetails: [QUIZ] });
    const { server } = await openAt('/admin');
    const row = (await screen.findByRole('heading', { level: 3, name: QUIZ.title })).closest('li')!;

    press(within(row).getByRole('button', { name: '部屋を作る' }));

    await waitFor(() => expect(within(screen.getByRole('main')).getByText('部屋につないでいます…')).toHaveFocus());
    act(() => {
      server.latest.open();
      server.latest.emit({
        type: 'hostReady',
        room: { title: QUIZ.title, questionCount: 1, phase: 'lobby', questionIndex: null },
      });
    });
    expect(screen.getByRole('heading', { level: 1, name: QUIZ.title })).toHaveFocus();
  });

  it('画面を移ると、前の画面の読み上げの文を領域に残さない', async () => {
    stubFakeApi();
    const { router, server } = await openAt(`/rooms/${'a'.repeat(64)}/host`);
    act(() => {
      server.latest.open();
      server.latest.emit({
        type: 'hostReady',
        room: { title: QUIZ.title, questionCount: 1, phase: 'lobby', questionIndex: null },
      });
    });
    act(() => server.latest.closeFromServer(1006));
    await waitFor(() => expect(liveRegion('polite')).toHaveTextContent(/^接続が切れました。つなぎ直しています/));

    await act(() => router.navigate({ to: '/admin' }));

    await screen.findByRole('heading', { level: 1, name: '問題セット' });
    expect(liveRegion('polite')).toBeEmptyDOMElement();
  });
});
