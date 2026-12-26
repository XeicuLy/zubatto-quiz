import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MAX_ROOMS_PER_HOST, type QuestionSetSummary } from '@zubatto-quiz/protocol';
import { describe, expect, it, vi } from 'vitest';

import { createAppRouter } from '@/router';

import { stubFakeApi } from '../../../test/fake-api';
import { FakeRoomServer } from '../../../test/fake-room-server';

const QUIZ: QuestionSetSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '2026 内輪クイズ',
  questionCount: 10,
  updatedAt: '2026-12-01T03:00:00.000Z',
};

/**
 * 問題セットの一覧の、その題名の行。進行中の部屋の行も同じ題名の見出しを持つ（部屋は問題セットの題名を写す）ので、
 * 「問題セットの一覧」の節の中だけを探す
 */
const setRowOf = async (title: string) =>
  within(await screen.findByRole('region', { name: '問題セットの一覧' }))
    .getByRole('heading', { level: 3, name: title })
    .closest('li')!;

/** 「部屋を作る」は一覧の行にあり、押すと進行画面へ移るので、router ごと開く */
async function openAdmin() {
  const server = new FakeRoomServer();
  const router = createAppRouter({
    history: createMemoryHistory({ initialEntries: ['/admin'] }),
    createRoomSocket: server.createSocket,
  });
  render(<RouterProvider router={router} />);
  await act(() => router.load());
  const row = await setRowOf(QUIZ.title);
  return { router, row };
}

describe('部屋を作る（F1）', () => {
  it('押すと、その問題セットから部屋を作り、その部屋の進行画面へ移る', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const { router, row } = await openAdmin();

    fireEvent.click(within(row).getByRole('button', { name: '部屋を作る' }));

    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/rooms\/[0-9a-f]{64}\/host$/));
    expect(api.requestsTo('POST', '/api/rooms')).toEqual([
      expect.objectContaining({ body: { questionSetId: QUIZ.id } }),
    ]);
  });

  it('部屋の作成の応答を待つあいだに一覧を離れたら、部屋ができても進行画面へは移らない', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    // 部屋の作成だけ、応答を手で返せるようにする。ほかは偽の API がそのまま答える
    const { release } = api.hold('POST', '/api/rooms');
    const roomRequests = () => api.requestsTo('POST', '/api/rooms');
    const { router, row } = await openAdmin();
    const visited: string[] = [];
    router.subscribe('onBeforeNavigate', ({ toLocation }) => visited.push(toLocation.pathname));

    fireEvent.click(within(row).getByRole('button', { name: '部屋を作る' }));
    await waitFor(() => expect(roomRequests()).toHaveLength(1));
    await act(() => router.navigate({ to: '/' }));
    // 比べるために、一覧へ戻ってもう一度押す。1つ目（部屋1）の応答を先に返し、2つ目（部屋2）で移り終えるのを待つ。
    // 応答のあとの処理は同じ長さなので、2つ目で移った時には、1つ目の応答の処理も終わっている
    await act(() => router.navigate({ to: '/admin' }));
    const rowAgain = await setRowOf(QUIZ.title);
    fireEvent.click(within(rowAgain).getByRole('button', { name: '部屋を作る' }));
    await waitFor(() => expect(roomRequests()).toHaveLength(2));
    release();
    const secondRoom = `/rooms/${'2'.padStart(64, '0')}/host`;
    await waitFor(() => expect(router.state.location.pathname).toBe(secondRoom));

    expect(visited.filter((path) => path.startsWith('/rooms/'))).toEqual([secondRoom]);
  });

  it('部屋の作成の応答を待つあいだに一覧を離れて戻っても、作れたら進行中の部屋に出る（#337）', async () => {
    stubFakeApi({ questionSets: [QUIZ] });
    // 部屋の作成だけ、サーバーが受け取る前で止める。一覧へ戻って部屋の一覧を読んだ時点では、まだ部屋が無い
    const fakeFetch = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST' && String(input).endsWith('/api/rooms')) {
        await held;
      }
      return fakeFetch(input, init);
    });
    const { router, row } = await openAdmin();

    fireEvent.click(within(row).getByRole('button', { name: '部屋を作る' }));
    await act(() => router.navigate({ to: '/' }));
    await act(() => router.navigate({ to: '/admin' }));
    await setRowOf(QUIZ.title);
    expect(screen.queryByRole('region', { name: '進行中の部屋' })).toBeNull();
    release();

    // 押した部品は消えているので移らないが、一覧は読み直して、できた部屋を出す
    const openRooms = await screen.findByRole('region', { name: '進行中の部屋' });
    expect(within(openRooms).getByRole('heading', { level: 3, name: QUIZ.title })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin');
  });

  // オフラインで押した mutation を止めておくと、つながったときに勝手に送られ、押した覚えのない時に画面が変わる（#332）
  it('オフラインで押したら、すぐ通信できないと知らせ、つながっても部屋を作らず、移らない', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const { router, row } = await openAdmin();

    api.goOffline();
    fireEvent.click(within(row).getByRole('button', { name: '部屋を作る' }));

    expect(await within(row).findByRole('alert')).toHaveTextContent(
      '通信できませんでした。つながっているか確かめてから、もう一度押してください。',
    );
    act(() => api.goOnline());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(api.requestsTo('POST', '/api/rooms')).toHaveLength(0);
    expect(router.state.location.pathname).toBe('/admin');
  });

  it('ログインが切れていたら、移らずにログインし直すよう促す', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const { router, row } = await openAdmin();

    api.expireSession();
    fireEvent.click(within(row).getByRole('button', { name: '部屋を作る' }));

    expect(await within(row).findByRole('alert')).toHaveTextContent('ログインが切れました');
    expect(within(row).getByRole('link', { name: 'ログインし直す' })).toHaveAttribute('href', '/login');
    expect(router.state.location.pathname).toBe('/admin');
  });

  // 作っているあいだボタンを disabled 属性にすると、フォーカスが body へ落ち、失敗しても戻らなかった（#331）
  it('作っているあいだも作れなかったあとも、押したボタンにフォーカスが残る。重ねて押しても送るのは1回', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const { row } = await openAdmin();
    api.expireSession();
    const { release } = api.hold('POST', '/api/rooms');
    const button = within(row).getByRole('button', { name: '部屋を作る' });
    button.focus();

    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
    // jsdom は disabled 属性になってもフォーカスを外さないので、上で disabled 属性でないことも確かめている
    expect(button).toHaveFocus();
    // ブラウザは、ボタンの上の Enter と Space をクリックに変える。そのクリックの既定の動き（フォームを送るなど）が取り消され、onClick も呼ばれない
    expect(fireEvent.click(button)).toBe(false);

    await act(async () => release());

    expect(await within(row).findByRole('alert')).toHaveTextContent('ログインが切れました');
    // 件数は結果が出たあとに読む。偽の API は要求の本文を読んでから記録するので、押した直後に読むと2本目を数え損ねる。
    // hold は止める前に記録するので、ここまでに送っていれば必ず数えられる
    expect(api.requestsTo('POST', '/api/rooms')).toHaveLength(1);
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute('aria-disabled');
  });

  it('上限まで部屋を開いていたら、移らずに、何を終えれば作れるかを知らせ、終える部屋を一覧に出す（所見 A6）', async () => {
    // 一覧を開いたあとに、別のタブで上限まで作ったことにする。はじめの一覧には、進行中の部屋が1つも出ていない
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const { router, row } = await openAdmin();
    expect(screen.queryByRole('region', { name: '進行中の部屋' })).toBeNull();
    for (let i = 0; i < MAX_ROOMS_PER_HOST; i++) {
      await fetch('/api/rooms', { method: 'POST', body: JSON.stringify({ questionSetId: QUIZ.id }) });
    }
    const button = within(row).getByRole('button', { name: '部屋を作る' });
    button.focus();

    fireEvent.click(button);

    expect(await within(row).findByRole('alert')).toHaveTextContent(
      `同時に開ける部屋は${MAX_ROOMS_PER_HOST}部屋までです。「進行中の部屋」から使わない部屋に戻って終えてから、もう一度押してください。`,
    );
    const listed = await screen.findByRole('region', { name: '進行中の部屋' });
    expect(within(listed).getAllByRole('link', { name: '進行に戻る' })).toHaveLength(MAX_ROOMS_PER_HOST);
    expect(router.state.location.pathname).toBe('/admin');
    expect(api.requestsTo('POST', '/api/rooms')).toHaveLength(MAX_ROOMS_PER_HOST + 1);
    expect(button).toHaveFocus();
  });

  it('別のタブで消した問題セットなら、一覧を読み直して行を消す', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const { row } = await openAdmin();

    // 別のタブで消したことにする
    await fetch(`/api/question-sets/${QUIZ.id}`, { method: 'DELETE' });
    fireEvent.click(within(row).getByRole('button', { name: '部屋を作る' }));

    await waitFor(() => expect(screen.queryByRole('heading', { level: 3, name: QUIZ.title })).toBeNull());
    expect(api.requestsTo('POST', '/api/rooms')).toHaveLength(1);
  });
});
