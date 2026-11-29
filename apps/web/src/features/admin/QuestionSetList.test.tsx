import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { QuestionSetSummary } from '@zubatto-quiz/protocol';
import { describe, expect, it } from 'vitest';

import { questionSetsQueryOptions } from '@/api/question-sets';
import { ANNOUNCE_DELAY_MS } from '@/components/a11y/announce';
import { createAppRouter } from '@/router';

import { stubFakeApi } from '../../../test/fake-api';
import { liveRegion } from '../../../test/live-region';

const QUIZ: QuestionSetSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '2026 内輪クイズ',
  questionCount: 10,
  // 日本の時刻で12月1日の12時
  updatedAt: '2026-12-01T03:00:00.000Z',
};
const WELCOME: QuestionSetSummary = {
  id: '22222222-2222-4222-8222-222222222222',
  title: '新人歓迎会クイズ',
  questionCount: 4,
  // UTC では11月19日だが、日本の時刻では11月20日
  updatedAt: '2026-11-19T15:30:00.000Z',
};

async function openAdmin() {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/admin'] }) });
  render(<RouterProvider router={router} />);
  await act(() => router.load());
  return router;
}

const rowOf = async (title: string) => (await screen.findByRole('heading', { level: 3, name: title })).closest('li')!;

describe('問題セットの一覧（F7）', () => {
  it('保存した問題セットを、問題の数と更新した日（日本の時刻）と一緒に並べる', async () => {
    stubFakeApi({ questionSets: [QUIZ, WELCOME] });

    await openAdmin();

    expect(await screen.findByRole('heading', { level: 1, name: '問題セット' })).toBeInTheDocument();
    expect(await rowOf(QUIZ.title)).toHaveTextContent('10問 / 12月1日に更新');
    expect(await rowOf(WELCOME.title)).toHaveTextContent('4問 / 11月20日に更新');
    expect(within(await rowOf(QUIZ.title)).getByRole('link', { name: '編集' })).toHaveAttribute(
      'href',
      `/admin/sets/${QUIZ.id}`,
    );
  });

  it('問題セットの並びに「問題セットの一覧」の見出しを付け、題名はその下の見出しにする（#337）', async () => {
    stubFakeApi({ questionSets: [QUIZ] });

    await openAdmin();

    const list = await screen.findByRole('region', { name: '問題セットの一覧' });
    expect(within(list).getByRole('heading', { level: 3, name: QUIZ.title })).toBeInTheDocument();
  });

  it('問題セットがまだなければ、作るよう促す', async () => {
    stubFakeApi({ questionSets: [] });

    await openAdmin();

    expect(await screen.findByText('まだ問題セットがありません')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '問題セットを作る' })).toHaveAttribute('href', '/admin/sets/new');
  });

  it('問題セットを作ると、何も保存せずに、空の作成画面へ移る', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const router = await openAdmin();

    const create = await screen.findByRole('link', { name: '問題セットを作る' });
    expect(create).toHaveAttribute('href', '/admin/sets/new');
    fireEvent.click(create);

    expect(await screen.findByRole('heading', { level: 1, name: '問題セットを作る' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/sets/new');
    expect(api.requestsTo('POST', '/api/question-sets')).toEqual([]);
  });

  it('消すときは確かめ、「やめる」を押せば何も消さない', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    expect(within(row).getByText('本当に消しますか？')).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'やめる' }));

    expect(within(row).queryByText('本当に消しますか？')).not.toBeInTheDocument();
    expect(api.received.filter((r) => r.method === 'DELETE')).toEqual([]);
  });

  it('消す確かめは、戻せないことを伝える alertdialog で、開くと「やめる」にフォーカスし、閉じたら「消す」へ戻す', async () => {
    stubFakeApi({ questionSets: [QUIZ] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    const dialog = within(row).getByRole('alertdialog', { name: '本当に消しますか？' });
    expect(dialog).toHaveAccessibleDescription('消した問題セットは戻せません。作ってある部屋は、そのまま使えます。');
    expect(within(dialog).getByRole('button', { name: 'やめる' })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'やめる' }));

    expect(within(row).getByRole('button', { name: '消す' })).toHaveFocus();
  });

  it('Esc でも、何も消さずに閉じて「消す」へ戻す', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    fireEvent.keyDown(within(row).getByRole('button', { name: '本当に消す' }), { key: 'Escape' });

    expect(within(row).queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: '消す' })).toHaveFocus();
    expect(api.received.filter((r) => r.method === 'DELETE')).toEqual([]);
  });

  it('確かめてから消すと、一覧からなくなる', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ, WELCOME] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    fireEvent.click(within(row).getByRole('button', { name: '本当に消す' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: QUIZ.title })).not.toBeInTheDocument());
    expect(api.requestsTo('DELETE', `/api/question-sets/${QUIZ.id}`)).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 3, name: WELCOME.title })).toBeInTheDocument();
  });

  it('消せたら、消える行の中にあったフォーカスを、見出しへ移す', async () => {
    stubFakeApi({ questionSets: [QUIZ, WELCOME] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    fireEvent.click(within(row).getByRole('button', { name: '本当に消す' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: QUIZ.title })).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1, name: '問題セット' })).toHaveFocus();
  });

  it('消せなかったら、一覧を読み直さず、行の中の誤りと確かめのフォーカスを残す', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ, WELCOME] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);
    const listReads = api.requestsTo('GET', '/api/question-sets').length;
    api.expireSession();

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    fireEvent.click(within(row).getByRole('button', { name: '本当に消す' }));

    expect(await within(row).findByRole('alert')).toHaveTextContent('ログインが切れました');
    // 401 で読み直すと、一覧ごと誤りに替わって行が消え、フォーカスも body に落ちる
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(within(row).getByRole('button', { name: 'やめる' })).toHaveFocus();
    expect(api.requestsTo('GET', '/api/question-sets')).toHaveLength(listReads);
  });

  // オフラインで押した mutation を止めておくと、つながったときに勝手に送られ、押した覚えのない時に画面が変わる（#332）
  it('オフラインで消したら、すぐ通信できないと知らせ、つながっても消さない', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ, WELCOME] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);

    api.goOffline();
    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    fireEvent.click(within(row).getByRole('button', { name: '本当に消す' }));

    expect(await within(row).findByRole('alert')).toHaveTextContent(
      '通信できませんでした。つながっているか確かめてから、もう一度押してください。',
    );
    act(() => api.goOnline());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(api.requestsTo('DELETE', `/api/question-sets/${QUIZ.id}`)).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 3, name: QUIZ.title })).toBeInTheDocument();
  });

  // 消しているあいだボタンを disabled 属性にすると、フォーカスが body へ落ち、失敗しても戻らない（#331）
  it('消しているあいだも消せなかったあとも、押した「本当に消す」にフォーカスが残る。重ねて押しても送るのは1回', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);
    api.expireSession();
    const { release } = api.hold('DELETE', `/api/question-sets/${QUIZ.id}`);
    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    const confirm = within(row).getByRole('button', { name: '本当に消す' });
    confirm.focus();

    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toHaveAttribute('aria-disabled', 'true'));
    // jsdom は disabled 属性になってもフォーカスを外さないので、上で disabled 属性でないことも確かめている
    expect(confirm).toHaveFocus();
    // ブラウザは、ボタンの上の Enter と Space をクリックに変える。そのクリックの既定の動き（フォームを送るなど）が取り消され、onClick も呼ばれない
    expect(fireEvent.click(confirm)).toBe(false);

    await act(async () => release());

    expect(await within(row).findByRole('alert')).toHaveTextContent('ログインが切れました');
    // 件数は結果が出たあとに読む。偽の API は要求の本文を読んでから記録するので、押した直後に読むと2本目を数え損ねる。
    // hold は止める前に記録するので、ここまでに送っていれば必ず数えられる
    expect(api.requestsTo('DELETE', `/api/question-sets/${QUIZ.id}`)).toHaveLength(1);
    expect(confirm).toHaveFocus();
    expect(confirm).not.toHaveAttribute('aria-disabled');
  });

  it('消せたら、消した問題セットの名前を toast で知らせる。読み上げは toast の領域だけが受け持つ', async () => {
    stubFakeApi({ questionSets: [QUIZ, WELCOME] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    fireEvent.click(within(row).getByRole('button', { name: '本当に消す' }));

    const toasts = screen.getByRole('region', { name: '通知' });
    expect(await within(toasts).findByText('「2026 内輪クイズ」を消しました')).toBeVisible();
    // Announcer にも渡すと2回読まれる
    await act(() => new Promise((resolve) => setTimeout(resolve, ANNOUNCE_DELAY_MS)));
    expect(liveRegion('polite')).toBeEmptyDOMElement();
  });

  it('別のタブで先に消していた（404）なら、一覧から消えるだけで、toast は出さない', async () => {
    stubFakeApi({ questionSets: [QUIZ, WELCOME] });
    await openAdmin();
    const row = await rowOf(QUIZ.title);
    // 一覧を読んだあとに、別のタブで消された
    stubFakeApi({ questionSets: [WELCOME] });

    fireEvent.click(within(row).getByRole('button', { name: '消す' }));
    fireEvent.click(within(row).getByRole('button', { name: '本当に消す' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: QUIZ.title })).not.toBeInTheDocument());
    expect(screen.getByRole('region', { name: '通知' })).toBeEmptyDOMElement();
  });

  it('一覧を開いているあいだにログインが切れたら、読み直したときにログインし直すよう促す', async () => {
    const api = stubFakeApi({ questionSets: [QUIZ] });
    const router = await openAdmin();
    await rowOf(QUIZ.title);

    // 入口のログインの確認を通ったあとで、サーバーのセッションが切れる
    api.expireSession();
    await act(() =>
      router.options.context.queryClient.invalidateQueries({ queryKey: questionSetsQueryOptions.queryKey }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('ログインが切れました');
    expect(screen.getByRole('link', { name: 'ログインし直す' })).toHaveAttribute('href', '/login');
  });
});
