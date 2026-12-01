import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { OpenRoom, QuestionSetSummary } from '@zubatto-quiz/protocol';
import { describe, expect, it, vi } from 'vitest';

import { createAppRouter } from '@/router';

import { stubFakeApi } from '../../../test/fake-api';
import { FakeRoomServer } from '../../../test/fake-room-server';

const QUIZ: QuestionSetSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '2026 内輪クイズ',
  questionCount: 3,
  updatedAt: '2026-12-01T03:00:00.000Z',
};
const LOBBY: OpenRoom = {
  roomId: 'a'.repeat(64),
  room: { title: '2026 内輪クイズ', questionCount: 3, phase: 'lobby', questionIndex: null },
  participantCount: 0,
  // 日本の時刻で11月29日の20時5分
  createdAt: '2026-11-29T11:05:00.000Z',
};
const PLAYING: OpenRoom = {
  roomId: 'b'.repeat(64),
  room: { title: '新人歓迎会クイズ', questionCount: 4, phase: 'accepting', questionIndex: 1 },
  participantCount: 12,
  createdAt: '2026-11-29T10:00:00.000Z',
};
const FINAL: OpenRoom = {
  roomId: 'c'.repeat(64),
  room: { title: '年末クイズ', questionCount: 5, phase: 'final', questionIndex: 4 },
  participantCount: 8,
  createdAt: '2026-11-28T10:00:00.000Z',
};

async function openAdmin() {
  const server = new FakeRoomServer();
  const router = createAppRouter({
    history: createMemoryHistory({ initialEntries: ['/admin'] }),
    createRoomSocket: server.createSocket,
  });
  render(<RouterProvider router={router} />);
  await act(() => router.load());
  return { router, server };
}

const openRooms = () => screen.findByRole('region', { name: '進行中の部屋' });
const roomRowOf = async (title: string) =>
  within(await openRooms())
    .getByRole('heading', { level: 3, name: title })
    .closest('li')!;

describe('進行中の部屋（#337・ADR 0018）', () => {
  it('開いている部屋を、題名・段階・参加者の数・作った時刻（日本の時刻）と一緒に、作った新しい順に並べる', async () => {
    stubFakeApi({ questionSets: [QUIZ], openRooms: [LOBBY, PLAYING, FINAL] });

    await openAdmin();

    const titles = within(await openRooms()).getAllByRole('heading', { level: 3 });
    expect(titles.map((title) => title.textContent)).toEqual(['2026 内輪クイズ', '新人歓迎会クイズ', '年末クイズ']);
    expect(await roomRowOf('2026 内輪クイズ')).toHaveTextContent('参加の受付中 / 0人 / 11月29日 20:05に作成');
    expect(await roomRowOf('新人歓迎会クイズ')).toHaveTextContent('第2問 / 全4問 / 12人 / 11月29日 19:00に作成');
    expect(await roomRowOf('年末クイズ')).toHaveTextContent('最終ランキング / 8人 / 11月28日 19:00に作成');
  });

  it('「進行に戻る」で、その部屋の進行の画面へ移り、ホスト用の入口でつなぐ', async () => {
    stubFakeApi({ questionSets: [QUIZ], openRooms: [LOBBY, PLAYING] });
    const { router, server } = await openAdmin();

    const back = within(await roomRowOf('新人歓迎会クイズ')).getByRole('link', { name: '進行に戻る' });
    expect(back).toHaveAttribute('href', `/rooms/${PLAYING.roomId}/host`);
    fireEvent.click(back);

    await waitFor(() => expect(router.state.location.pathname).toBe(`/rooms/${PLAYING.roomId}/host`));
    // 接続は、移った先の読み込みが終わってから route の onEnter が開く
    await waitFor(() => expect(server.sockets).toHaveLength(1));
    expect(server.latest.url).toBe(`ws://localhost:3000/api/rooms/${PLAYING.roomId}/ws/host`);
  });

  it('部屋の ID を文字として出さない（S3）', async () => {
    stubFakeApi({ questionSets: [QUIZ], openRooms: [LOBBY] });

    await openAdmin();

    expect(await openRooms()).not.toHaveTextContent(LOBBY.roomId);
  });

  it('開いている部屋が無ければ、節ごと出さない', async () => {
    stubFakeApi({ questionSets: [QUIZ] });

    await openAdmin();

    expect(await screen.findByRole('heading', { level: 3, name: QUIZ.title })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '進行中の部屋' })).toBeNull();
  });

  it('部屋を作って進行の画面へ移り、一覧へ戻ると、作った部屋が出る', async () => {
    stubFakeApi({ questionSets: [QUIZ] });
    const { router } = await openAdmin();

    fireEvent.click(await screen.findByRole('button', { name: '部屋を作る' }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/rooms\/[0-9a-f]{64}\/host$/));
    // まだつながっていないので、確かめずに離れられる
    await act(() => router.navigate({ to: '/admin' }));

    expect(await roomRowOf(QUIZ.title)).toHaveTextContent('参加の受付中 / 0人');
  });

  // 404 は、部屋の一覧を持たない API（Go の練習環境、ADR 0008）につないだときに起きる。4xx なのでやり直さずにすぐ知らせる
  it('部屋の一覧を読めなかったら、問題セットの一覧はそのまま出し、節の中で知らせる', async () => {
    stubFakeApi({ questionSets: [QUIZ], openRooms: [LOBBY] });
    const fakeFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.href;
      if (new URL(url, 'http://localhost:3000').pathname === '/api/rooms') {
        return Response.json({ error: 'not_found' }, { status: 404 });
      }
      return fakeFetch(input, init);
    });

    await openAdmin();

    expect(await screen.findByRole('heading', { level: 3, name: QUIZ.title })).toBeInTheDocument();
    expect(within(await openRooms()).getByRole('alert')).toHaveTextContent('進行中の部屋を読めませんでした');
  });

  it('一覧を開いているあいだにログインが切れたら、問題セットの一覧の知らせだけを出す（同じ知らせを2つ並べない）', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ], openRooms: [LOBBY] });
    const { router } = await openAdmin();
    await openRooms();

    // 入口のログインの確認を通ったあとで、サーバーのセッションが切れる。窓に戻ったときの読み直しと同じく、どちらも読み直す
    api.expireSession();
    await act(() => router.options.context.queryClient.invalidateQueries());

    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));
    expect(screen.getByRole('alert')).toHaveTextContent('ログインが切れました');
    expect(screen.queryByRole('region', { name: '進行中の部屋' })).toBeNull();
  });
});
