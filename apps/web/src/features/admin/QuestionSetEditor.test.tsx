import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MAX_QUESTION_SETS_PER_HOST, type QuestionSetDetail } from '@zubatto-quiz/protocol';
import { describe, expect, it, vi } from 'vitest';

import { createAppRouter } from '@/router';

import { stubFakeApi } from '../../../test/fake-api';
import { stubResizeObserver } from '../../../test/resize-observer';

const SET: QuestionSetDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '2026 内輪クイズ',
  questions: [
    {
      text: '部長の十八番は？',
      choices: ['演歌', 'アニソン', '洋楽ロック', '歌わない'],
      correctIndex: 1,
      limitMs: 10_000,
    },
    { text: 'ポトス太郎は夏を越せた？', choices: ['越せた', '枯れた'], correctIndex: 0, limitMs: 5_000 },
  ],
};

const EDIT_PATH = `/admin/sets/${SET.id}`;
const NEW_PATH = '/admin/sets/new';

/** 一覧から移ってきたことにして開く。戻る操作でどこへ戻るかを確かめるため */
async function openEditor(path = EDIT_PATH) {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/admin', path] }) });
  const view = render(<RouterProvider router={router} />);
  await act(() => router.load());
  return { router, unmount: view.unmount };
}

const card = (number: number) => screen.getByRole('listitem', { name: `第${number}問` });
const cardTitles = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
const saveButton = () => screen.getByRole('button', { name: '保存する' });
const saveAndListButton = () => screen.getByRole('button', { name: '保存して一覧へ' });
const toasts = () => screen.getByRole('region', { name: '通知' });

describe('問題セットの編集（F4・F7・F9）', () => {
  it('開くと、保存した問題セットが入っている', async () => {
    stubFakeApi({ questionSetDetails: [SET] });

    await openEditor();

    expect(await screen.findByLabelText('問題セットの名前')).toHaveValue(SET.title);
    expect(within(card(1)).getByLabelText('問題文')).toHaveValue('部長の十八番は？');
    expect(within(card(1)).getByRole('radio', { name: '選択肢2を正解にする' })).toBeChecked();
    expect(within(card(1)).getByLabelText('制限時間')).toHaveValue(10);
    expect(within(card(2)).getByLabelText('選択肢2')).toHaveValue('枯れた');
    expect(within(card(2)).getByLabelText('制限時間')).toHaveValue(5);
  });

  it('問題を追加・並べ替え・削除ができる。追加した問題は2択・正解なし・10秒で始まる', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');

    fireEvent.click(screen.getByRole('button', { name: '問題を追加' }));
    expect(cardTitles()).toEqual(['第1問', '第2問', '第3問']);
    expect(within(card(3)).getAllByRole('textbox', { name: /^選択肢/ })).toHaveLength(2);
    expect(within(card(3)).getByLabelText('制限時間')).toHaveValue(10);
    for (const radio of within(card(3)).getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }

    fireEvent.click(within(card(2)).getByRole('button', { name: '第2問を上へ' }));
    expect(within(card(1)).getByLabelText('問題文')).toHaveValue('ポトス太郎は夏を越せた？');
    expect(within(card(2)).getByLabelText('問題文')).toHaveValue('部長の十八番は？');

    fireEvent.click(within(card(1)).getByRole('button', { name: 'この問題を消す' }));
    expect(cardTitles()).toEqual(['第1問', '第2問']);
    expect(within(card(1)).getByLabelText('問題文')).toHaveValue('部長の十八番は？');
  });

  it('保存して開き直すと、同じ内容になる（F7）', async () => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    const first = await openEditor();
    await screen.findByLabelText('問題セットの名前');

    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '書き換えた名前' } });
    fireEvent.click(within(card(2)).getByRole('button', { name: '選択肢を追加' }));
    fireEvent.change(within(card(2)).getByLabelText('選択肢3'), { target: { value: '植え替えた' } });
    fireEvent.click(within(card(2)).getByRole('radio', { name: '選択肢3を正解にする' }));
    fireEvent.change(within(card(2)).getByLabelText('制限時間'), { target: { value: '30' } });
    fireEvent.click(saveButton());

    // 成功は toast だけで知らせ、保存の帯には出さない（2回読まれないため）
    expect(await within(toasts()).findByText('「書き換えた名前」を保存しました')).toBeVisible();
    expect(screen.queryByText('保存しました')).not.toBeInTheDocument();
    expect(screen.queryByText('保存していない変更があります')).not.toBeInTheDocument();
    expect(api.requestsTo('PUT', `/api/question-sets/${SET.id}`)).toHaveLength(1);

    first.unmount();
    await openEditor();

    expect(await screen.findByLabelText('問題セットの名前')).toHaveValue('書き換えた名前');
    expect(within(card(2)).getByLabelText('選択肢3')).toHaveValue('植え替えた');
    expect(within(card(2)).getByRole('radio', { name: '選択肢3を正解にする' })).toBeChecked();
    expect(within(card(2)).getByLabelText('制限時間')).toHaveValue(30);
  });

  // 上のテストは router を作り直す（ページの読み込み直しと同じ）。こちらは同じ router のまま行き来し、
  // 離れた match を Router が持っていても、保存する前の loaderData から下書きを作らないことを確かめる
  it('「保存して一覧へ」のあと同じセットを開き直すと、保存した内容が出る', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    const { router } = await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '書き換えた名前' } });

    fireEvent.click(saveAndListButton());
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    // 一覧が出てから、その「編集」で開き直す。人が押すのと同じく、一覧の loader を待ち終えてから移る
    await screen.findByRole('heading', { level: 3, name: '書き換えた名前' });
    fireEvent.click(screen.getByRole('link', { name: '編集' }));

    expect(await screen.findByLabelText('問題セットの名前')).toHaveValue('書き換えた名前');
  });

  it('「保存する」で留まってから一覧へ移り、同じセットを開き直すと、保存した内容が出る', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '書き換えた名前' } });
    fireEvent.click(saveButton());
    await within(toasts()).findByText('「書き換えた名前」を保存しました');

    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));
    await screen.findByRole('heading', { level: 3, name: '書き換えた名前' });
    fireEvent.click(screen.getByRole('link', { name: '編集' }));

    expect(await screen.findByLabelText('問題セットの名前')).toHaveValue('書き換えた名前');
  });

  it('読み終える前に離れ、別のタブで保存されてから開き直すと、離れる前の応答を待たずに読み直す', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    // 最初の GET は、保存する前の中身で答えたまま、返すのを止めておく
    const fakeFetch = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fakeFetch(input, init);
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.href;
      if ((init?.method ?? 'GET') === 'GET' && url.endsWith(`/api/question-sets/${SET.id}`) && first) {
        first = false;
        await held;
      }
      return response;
    });
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/admin'] }) });
    // 編集画面の loader が読んだ回数。開き直した loader が読み始めてから、止めた応答を返すため
    const query = vi.spyOn(router.options.context.queryClient, 'query');
    const editorLoads = () => query.mock.calls.filter(([options]) => options.queryKey[1] === SET.id).length;
    render(<RouterProvider router={router} />);
    await act(() => router.load());

    fireEvent.click(await screen.findByRole('link', { name: '編集' }));
    await waitFor(() => expect(editorLoads()).toBe(1));
    await act(() => router.navigate({ to: '/' }));
    await act(() => router.navigate({ to: '/admin' }));

    // 別のタブで保存する
    await fetch(`/api/question-sets/${SET.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '別のタブの名前', questions: SET.questions }),
    });

    fireEvent.click(await screen.findByRole('link', { name: '編集' }));
    await waitFor(() => expect(editorLoads()).toBe(2));
    await act(async () => release());

    expect(await screen.findByLabelText('問題セットの名前')).toHaveValue('別のタブの名前');
  });

  it('正解を選んでいない問題があれば保存せず、直すところを示し、直すと誤りが消える（F4）', async () => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');

    fireEvent.click(screen.getByRole('button', { name: '問題を追加' }));
    fireEvent.change(within(card(3)).getByLabelText('問題文'), { target: { value: '新しい問題' } });
    fireEvent.change(within(card(3)).getByLabelText('選択肢1'), { target: { value: 'はい' } });
    fireEvent.change(within(card(3)).getByLabelText('選択肢2'), { target: { value: 'いいえ' } });
    // 保存を押すまでは、誤りを出さない
    expect(screen.queryByText('正解を1つ選んでください。')).not.toBeInTheDocument();

    fireEvent.click(saveButton());

    expect(await screen.findByText('第3問に直すところがあります')).toBeInTheDocument();
    expect(within(card(3)).getByText('正解を1つ選んでください。')).toBeInTheDocument();
    // 正解の誤りは選択肢と正解のまとまりの説明なので、まとまりの最初のラジオへ移す
    expect(within(card(3)).getByRole('radio', { name: '選択肢1を正解にする' })).toHaveFocus();
    expect(api.requestsTo('PUT', `/api/question-sets/${SET.id}`)).toEqual([]);

    // 一度保存を押したあとは、直したそばから誤りが消える
    fireEvent.click(within(card(3)).getByRole('radio', { name: '選択肢1を正解にする' }));
    expect(screen.queryByText('正解を1つ選んでください。')).not.toBeInTheDocument();
    expect(screen.queryByText('第3問に直すところがあります')).not.toBeInTheDocument();

    fireEvent.click(saveButton());
    expect(await within(toasts()).findByText(`「${SET.title}」を保存しました`)).toBeVisible();
  });

  it('直すところがあれば、「保存して一覧へ」でも保存せず、編集画面に留まる（F4）', async () => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    const { router } = await openEditor();
    await screen.findByLabelText('問題セットの名前');

    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '' } });
    fireEvent.click(saveAndListButton());

    expect(await screen.findByText('問題セットの名前に直すところがあります')).toBeInTheDocument();
    expect(api.requestsTo('PUT', `/api/question-sets/${SET.id}`)).toEqual([]);
    expect(router.state.location.pathname).toBe(EDIT_PATH);
  });

  it('名前を空にして保存すると、名前の欄に誤りを出して読み上げる（F4）', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');

    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '' } });
    fireEvent.click(saveButton());

    expect(screen.getByLabelText('問題セットの名前')).toHaveAccessibleDescription('問題セットの名前を入れてください。');
    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain(
      '問題セットの名前を入れてください。',
    );
  });

  it('選択肢は4つより増やせず、2つより減らせない（F4）', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');

    // 第1問は4択、第2問は2択
    expect(within(card(1)).queryByRole('button', { name: '選択肢を追加' })).not.toBeInTheDocument();
    expect(within(card(2)).getByRole('button', { name: '選択肢1を消す' })).toBeDisabled();
  });

  it('保存していない変更があれば、離れる前に確かめ、「編集に戻る」なら書いた内容が残る', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    const { router } = await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: 'まだ保存していない' } });

    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));
    const dialog = await screen.findByRole('alertdialog', { name: '保存していない変更があります' });
    // 押し間違えても書いた内容が消えない方に、初めからフォーカスがある
    expect(within(dialog).getByRole('button', { name: '編集に戻る' })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: '編集に戻る' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe(EDIT_PATH);
    expect(screen.getByLabelText('問題セットの名前')).toHaveValue('まだ保存していない');

    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存せずに離れる' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
  });

  it('離れる確かめは保存の帯に出し、Esc でも編集に戻って、押したリンクへフォーカスを戻す', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    const { router } = await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: 'まだ保存していない' } });

    const back = screen.getByRole('link', { name: '問題セットの一覧に戻る' });
    back.focus();
    fireEvent.click(back);
    const dialog = await screen.findByRole('alertdialog', { name: '保存していない変更があります' });
    expect(dialog).toHaveAccessibleDescription('このまま離れると、書いた内容は消えます。');
    // 画面を覆わず、保存の帯の中身と入れ替わる
    expect(dialog).not.toHaveAttribute('aria-modal');
    expect(screen.queryByRole('button', { name: '保存する' })).not.toBeInTheDocument();

    fireEvent.keyDown(within(dialog).getByRole('button', { name: '編集に戻る' }), { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe(EDIT_PATH);
    expect(back).toHaveFocus();
    expect(saveButton()).toBeInTheDocument();
  });

  it('保存したあとや、何も変えていなければ、確かめずに離れる', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    const { router } = await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '保存する名前' } });
    fireEvent.click(saveButton());
    await within(toasts()).findByText('「保存する名前」を保存しました');

    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    // 一覧も、保存した名前で読み直している
    expect(await screen.findByRole('heading', { level: 3, name: '保存する名前' })).toBeInTheDocument();
  });

  it('「保存して一覧へ」は、保存してから確かめずに一覧へ移り、一覧でも toast が見える', async () => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    const { router } = await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '書き終えた名前' } });

    fireEvent.click(saveAndListButton());

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.requestsTo('PUT', `/api/question-sets/${SET.id}`)).toHaveLength(1);
    expect(await screen.findByRole('heading', { level: 3, name: '書き終えた名前' })).toBeInTheDocument();
    expect(within(toasts()).getByText('「書き終えた名前」を保存しました')).toBeVisible();
  });

  it('保存のときにログインが切れていたら、ログインし直すよう促し、書いた内容は残す', async () => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '消えては困る名前' } });

    api.expireSession();
    fireEvent.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('ログインが切れました');
    expect(screen.getByLabelText('問題セットの名前')).toHaveValue('消えては困る名前');
  });

  // オフラインで押した mutation を止めておくと、つながったときに勝手に送られ、押した覚えのない時に画面が変わる（#332）
  it('オフラインで保存したら、すぐ通信できないと知らせ、つながっても保存しない。書いた内容は残す', async () => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    const { router } = await openEditor();
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '消えては困る名前' } });

    api.goOffline();
    fireEvent.click(saveAndListButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '通信できませんでした。つながっているか確かめてから、もう一度押してください。',
    );
    act(() => api.goOnline());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(api.requestsTo('PUT', `/api/question-sets/${SET.id}`)).toHaveLength(0);
    expect(router.state.location.pathname).toBe(EDIT_PATH);
    expect(screen.getByLabelText('問題セットの名前')).toHaveValue('消えては困る名前');
  });

  it('保存の帯の高さを測り、ページの下の余白とスクロールの余白に使う。離れたら外す', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    const resizes = stubResizeObserver();
    const { unmount } = await openEditor();
    await screen.findByLabelText('問題セットの名前');
    const root = document.documentElement;

    // 帯は中身（確かめ・保存の失敗）で高さが変わるので、決め打ちせず測った値を使う。管理画面の枠はヘッダーも測る
    const bar = resizes.watched().find((element) => element.contains(saveButton()));
    expect(bar).toBeDefined();
    act(() => resizes.resize(bar!, 130));
    expect(root.style.getPropertyValue('--fixed-bar-height')).toBe('130px');

    unmount();
    expect(root.style.getPropertyValue('--fixed-bar-height')).toBe('');
    expect(resizes.watched()).toEqual([]);
  });

  it('ない（または他人の）問題セットを開くと、見つからないと知らせて一覧へ戻れるようにする', async () => {
    stubFakeApi({ questionSetDetails: [SET] });

    await openEditor('/admin/sets/99999999-9999-4999-8999-999999999999');

    expect(await screen.findByRole('heading', { name: '問題セットが見つかりません' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '問題セットの一覧に戻る' })).toHaveAttribute('href', '/admin');
  });
});

describe('問題セットを作る（F4・F7）', () => {
  /** 空の下書きの第1問に、保存できる中身を入れる */
  function fillNewSet(title: string) {
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: title } });
    fireEvent.change(within(card(1)).getByLabelText('問題文'), { target: { value: '部長の十八番は？' } });
    fireEvent.change(within(card(1)).getByLabelText('選択肢1'), { target: { value: '演歌' } });
    fireEvent.change(within(card(1)).getByLabelText('選択肢2'), { target: { value: 'アニソン' } });
    fireEvent.click(within(card(1)).getByRole('radio', { name: '選択肢2を正解にする' }));
  }

  it('空の下書きで始まり、入れる値の例を placeholder で見せる。開いただけでは何も作らない', async () => {
    const api = stubFakeApi();

    await openEditor(NEW_PATH);

    expect(await screen.findByRole('heading', { level: 1, name: '問題セットを作る' })).toBeInTheDocument();
    expect(screen.getByLabelText('問題セットの名前')).toHaveValue('');
    expect(screen.getByLabelText('問題セットの名前')).toHaveAttribute('placeholder', '例: 2026 内輪クイズ');
    expect(cardTitles()).toEqual(['第1問']);
    expect(within(card(1)).getByLabelText('問題文')).toHaveValue('');
    expect(within(card(1)).getByLabelText('問題文')).toHaveAttribute('placeholder', '例: 部長の十八番は？');
    // placeholder は名前の代わりにならないので、選択肢の名前は番号のまま
    const choices = within(card(1)).getAllByRole('textbox', { name: /^選択肢\d$/ });
    expect(choices.map((choice) => [choice.getAttribute('aria-label'), choice.getAttribute('placeholder')])).toEqual([
      ['選択肢1', '例: 演歌'],
      ['選択肢2', '例: アニソン'],
    ]);
    for (const radio of within(card(1)).getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
    expect(within(card(1)).getByLabelText('制限時間')).toHaveValue(10);
    expect(api.requestsTo('POST', '/api/question-sets')).toEqual([]);
  });

  it('追加した選択肢にも、番号ごとの例を出す', async () => {
    stubFakeApi();
    await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');

    fireEvent.click(within(card(1)).getByRole('button', { name: '選択肢を追加' }));
    fireEvent.click(within(card(1)).getByRole('button', { name: '選択肢を追加' }));

    expect(within(card(1)).getByLabelText('選択肢3')).toHaveAttribute('placeholder', '例: 洋楽ロック');
    expect(within(card(1)).getByLabelText('選択肢4')).toHaveAttribute('placeholder', '例: 歌わない');
  });

  it('空のまま保存すると、作らずに直すところを示す', async () => {
    const api = stubFakeApi();
    const { router } = await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');

    fireEvent.click(saveButton());

    expect(await screen.findByText('問題セットの名前・第1問に直すところがあります')).toBeInTheDocument();
    expect(api.requestsTo('POST', '/api/question-sets')).toEqual([]);
    expect(router.state.location.pathname).toBe(NEW_PATH);
  });

  it('空のまま保存すると、上から最初の誤りの欄へフォーカスを移す。直して押し直すと、次の誤りへ移す', async () => {
    stubFakeApi();
    await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');

    fireEvent.click(saveButton());
    expect(screen.getByLabelText('問題セットの名前')).toHaveFocus();

    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '内輪クイズ' } });
    fireEvent.click(saveAndListButton());
    expect(within(card(1)).getByLabelText('問題文')).toHaveFocus();
  });

  it('「保存する」で作り、その編集画面へ置き換えて移って「保存する」にフォーカスし、作ったことを toast で知らせる', async () => {
    const api = stubFakeApi();
    const { router } = await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');
    fillNewSet('新しく作った問題セット');

    fireEvent.click(saveButton());

    expect(await screen.findByRole('heading', { level: 1, name: '問題セットの編集' })).toBeInTheDocument();
    expect(router.state.location.pathname).toMatch(/^\/admin\/sets\/[0-9a-f-]{36}$/);
    expect(saveButton()).toHaveFocus();
    expect(within(toasts()).getByText('「新しく作った問題セット」を作りました')).toBeVisible();
    // 移った先は、作ったセットを読み直した内容で始まる
    expect(screen.getByLabelText('問題セットの名前')).toHaveValue('新しく作った問題セット');
    expect(within(card(1)).getByRole('radio', { name: '選択肢2を正解にする' })).toBeChecked();
    expect(api.requestsTo('POST', '/api/question-sets')).toHaveLength(1);

    // 置き換えたので、戻ると空の作成画面ではなく一覧へ戻る
    act(() => router.history.back());
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
  });

  it('作って移った先を読んでいるあいだは、元の画面に打てない（打っても移った先で消えるため）', async () => {
    const api = stubFakeApi();
    // 移った先の loader が読む GET を、止めておく
    const fakeFetch = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.href;
      if ((init?.method ?? 'GET') === 'GET' && /\/api\/question-sets\/[0-9a-f-]{36}$/.test(url)) {
        await held;
      }
      return fakeFetch(input, init);
    });
    const { router } = await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');
    fillNewSet('読んでいるあいだの問題セット');

    fireEvent.click(saveButton());

    await waitFor(() => expect(api.requestsTo('POST', '/api/question-sets')).toHaveLength(1));
    await waitFor(() => expect(router.state.status).toBe('pending'));
    expect(screen.getByRole('heading', { level: 1, name: '問題セットを作る' })).toBeInTheDocument();
    expect(screen.getByLabelText('問題セットの名前').closest('[inert]')).not.toBeNull();
    expect(saveButton().closest('[inert]')).not.toBeNull();
    // 移った先を描き終えた時点で、新しい画面が inert でないかを記録する。ブラウザは inert の中へフォーカスを移せず、
    // 「保存する」へのフォーカスも、画面を移ったあとの見出しへのフォーカスも黙って失敗する（jsdom は inert でも移せる）
    const inertWhenRendered: boolean[] = [];
    router.subscribe('onRendered', () => {
      inertWhenRendered.push(document.querySelector('main')?.closest('[inert]') !== null);
      inertWhenRendered.push(saveButton().closest('[inert]') !== null);
    });

    await act(async () => release());

    expect(await screen.findByRole('heading', { level: 1, name: '問題セットの編集' })).toBeInTheDocument();
    expect(inertWhenRendered).toEqual([false, false]);
    expect(saveButton()).toHaveFocus();
  });

  it('「保存して一覧へ」で作ってから一覧へ移り、一覧に作った問題セットが並ぶ', async () => {
    const api = stubFakeApi();
    const { router } = await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');
    fillNewSet('書き終えた問題セット');

    fireEvent.click(saveAndListButton());

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(await screen.findByRole('heading', { level: 3, name: '書き終えた問題セット' })).toBeInTheDocument();
    expect(within(toasts()).getByText('「書き終えた問題セット」を作りました')).toBeVisible();
    expect(api.requestsTo('POST', '/api/question-sets')).toHaveLength(1);
  });

  it('上限まで持っているホストが作ろうとすると、上限の文と、別のタブで一覧を開くリンクを出し、下書きのまま留まる（所見 A6）', async () => {
    const full = Array.from({ length: MAX_QUESTION_SETS_PER_HOST }, (_, i) => ({
      id: `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`,
      title: `問題セット${i + 1}`,
      questionCount: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
    }));
    const api = stubFakeApi({ questionSets: full });
    const { router } = await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');
    fillNewSet('51個目の問題セット');

    fireEvent.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `問題セットは${MAX_QUESTION_SETS_PER_HOST}個までしか作れません。別のタブで一覧を開いて、使わない問題セットを消してから、もう一度保存してください。`,
    );
    const link = screen.getByRole('link', { name: '別のタブで一覧を開いて' });
    expect(link).toHaveAttribute('href', '/admin');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener');
    expect(api.requestsTo('POST', '/api/question-sets')).toHaveLength(1);
    expect(router.state.location.pathname).toBe(NEW_PATH);
    expect(screen.getByLabelText('問題セットの名前')).toHaveValue('51個目の問題セット');
  });

  it('何か打ったら、作る前に離れようとすると確かめる', async () => {
    stubFakeApi();
    const { router } = await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');
    fireEvent.change(screen.getByLabelText('問題セットの名前'), { target: { value: '書きかけ' } });

    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));

    expect(await screen.findByRole('alertdialog', { name: '保存していない変更があります' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(NEW_PATH);
  });

  it('何も打たずに離れたら、確かめずに移り、一覧に何も増えない', async () => {
    const api = stubFakeApi();
    const { router } = await openEditor(NEW_PATH);
    await screen.findByLabelText('問題セットの名前');

    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await screen.findByText('まだ問題セットがありません')).toBeInTheDocument();
    expect(api.requestsTo('POST', '/api/question-sets')).toEqual([]);
  });
});

// 保存のあいだボタンを disabled 属性にすると、フォーカスが body へ落ち、保存が終わっても戻らなかった（#331）
describe('選択肢のコメント（F20）', () => {
  const WITH_COMMENTS: QuestionSetDetail = {
    ...SET,
    questions: [{ ...SET.questions[0]!, choiceComments: ['', '正解！入社した年のアニメ', '', ''] }, SET.questions[1]!],
  };

  it('開くと、コメントのある問題だけ欄が開いていて、書いたコメントが入っている', async () => {
    stubFakeApi({ questionSetDetails: [WITH_COMMENTS] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');

    expect(within(card(1)).getByLabelText('選択肢2のコメント')).toHaveValue('正解！入社した年のアニメ');
    expect(within(card(1)).getByLabelText('選択肢1のコメント')).toHaveValue('');
    expect(within(card(2)).queryByLabelText('選択肢1のコメント')).not.toBeInTheDocument();
    expect(within(card(2)).getByRole('button', { name: '選択肢にコメントを書く' })).toBeInTheDocument();
  });

  it('41字や改行があれば保存せず、欄の下に誤りを出して、上から最初の誤りの欄へフォーカスを移す', async () => {
    const api = stubFakeApi({ questionSetDetails: [WITH_COMMENTS] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');

    fireEvent.change(within(card(1)).getByLabelText('選択肢3のコメント'), { target: { value: '一行目\n二行目' } });
    fireEvent.click(within(card(2)).getByRole('button', { name: '選択肢にコメントを書く' }));
    fireEvent.change(within(card(2)).getByLabelText('選択肢2のコメント'), { target: { value: 'あ'.repeat(41) } });
    fireEvent.click(saveButton());

    expect(screen.getByText('第1問・第2問に直すところがあります')).toBeInTheDocument();
    expect(within(card(1)).getByLabelText('選択肢3のコメント')).toHaveFocus();
    expect(within(card(1)).getByLabelText('選択肢3のコメント')).toHaveAccessibleDescription(
      'コメントに改行やタブは入れられません。 7/40',
    );
    expect(within(card(2)).getByLabelText('選択肢2のコメント')).toHaveAccessibleDescription(
      'コメントは40字までです。 41/40',
    );
    expect(api.requestsTo('PUT', `/api/question-sets/${SET.id}`)).toEqual([]);

    fireEvent.change(within(card(1)).getByLabelText('選択肢3のコメント'), { target: { value: '洋楽は聴かない' } });
    fireEvent.click(saveButton());
    expect(within(card(2)).getByLabelText('選択肢2のコメント')).toHaveFocus();
  });

  it('書いたコメントを保存し、開き直すと欄が開いて同じコメントが入っている', async () => {
    stubFakeApi({ questionSetDetails: [SET] });
    const first = await openEditor();
    await screen.findByLabelText('問題セットの名前');

    fireEvent.click(within(card(2)).getByRole('button', { name: '選択肢にコメントを書く' }));
    fireEvent.change(within(card(2)).getByLabelText('選択肢2のコメント'), {
      target: { value: '  水をやり忘れた🌱  ' },
    });
    fireEvent.click(saveButton());
    expect(await within(toasts()).findByText(`「${SET.title}」を保存しました`)).toBeVisible();

    first.unmount();
    await openEditor();

    expect(await within(card(2)).findByLabelText('選択肢2のコメント')).toHaveValue('水をやり忘れた🌱');
    expect(within(card(1)).queryByLabelText('選択肢1のコメント')).not.toBeInTheDocument();
  });
});

describe('編集の操作のあとのフォーカス', () => {
  async function openSet() {
    stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');
  }

  it('問題を足したら、足した問題の問題文へ移し、続けて書ける', async () => {
    await openSet();

    fireEvent.click(screen.getByRole('button', { name: '問題を追加' }));

    expect(within(card(3)).getByLabelText('問題文')).toHaveFocus();
  });

  it('選択肢を足したら、足した欄へ移す。4つになって「選択肢を追加」が消えても、フォーカスは足した欄にある', async () => {
    await openSet();

    fireEvent.click(within(card(2)).getByRole('button', { name: '選択肢を追加' }));
    expect(within(card(2)).getByLabelText('選択肢3')).toHaveFocus();

    fireEvent.click(within(card(2)).getByRole('button', { name: '選択肢を追加' }));
    expect(within(card(2)).queryByRole('button', { name: '選択肢を追加' })).not.toBeInTheDocument();
    expect(within(card(2)).getByLabelText('選択肢4')).toHaveFocus();
  });

  it('問題を消したら、同じ位置に来た問題の見出しへ移す（「この問題を消す」へは移さず、続けて押しても消えない）', async () => {
    await openSet();

    fireEvent.click(within(card(1)).getByRole('button', { name: 'この問題を消す' }));

    expect(screen.getByRole('heading', { level: 2, name: '第1問' })).toHaveFocus();
    expect(within(card(1)).getByLabelText('問題文')).toHaveValue('ポトス太郎は夏を越せた？');
  });

  it('選択肢を消したら、同じ位置に来た選択肢の欄へ移す', async () => {
    await openSet();

    fireEvent.click(within(card(1)).getByRole('button', { name: '選択肢2を消す' }));

    expect(within(card(1)).getByLabelText('選択肢2')).toHaveFocus();
    expect(within(card(1)).getByLabelText('選択肢2')).toHaveValue('洋楽ロック');
  });

  it('並べ替えたら、動いた問題のボタンに残る。端に着いて「上へ」が押せなくなったら、同じ問題の「下へ」へ移す', async () => {
    await openSet();

    fireEvent.click(within(card(2)).getByRole('button', { name: '第2問を上へ' }));

    expect(within(card(1)).getByLabelText('問題文')).toHaveValue('ポトス太郎は夏を越せた？');
    expect(within(card(1)).getByRole('button', { name: '第1問を下へ' })).toHaveFocus();

    fireEvent.click(within(card(1)).getByRole('button', { name: '第1問を下へ' }));

    expect(within(card(2)).getByLabelText('問題文')).toHaveValue('ポトス太郎は夏を越せた？');
    expect(within(card(2)).getByRole('button', { name: '第2問を上へ' })).toHaveFocus();
  });
});

describe('保存しているあいだのフォーカスと二度押し', () => {
  it('「保存する」は、保存しているあいだも保存できたあとも、フォーカスが残る。重ねて押しても送るのは1回', async () => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    const { release } = api.hold('PUT', `/api/question-sets/${SET.id}`);
    await openEditor();
    await screen.findByLabelText('問題セットの名前');
    saveButton().focus();

    fireEvent.click(saveButton());
    await screen.findByText('保存しています…');

    // jsdom は disabled 属性になってもフォーカスを外さないので、disabled 属性でないことも確かめる
    expect(saveButton()).toHaveFocus();
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
    // ブラウザは、ボタンの上の Enter と Space をクリックに変える。そのクリックの既定の動き（フォームを送るなど）が取り消され、onClick も呼ばれない
    expect(fireEvent.click(saveButton())).toBe(false);
    expect(fireEvent.click(saveAndListButton())).toBe(false);

    await act(async () => release());

    expect(await within(toasts()).findByText(`「${SET.title}」を保存しました`)).toBeVisible();
    // 件数は結果が出たあとに読む。偽の API は要求の本文を読んでから記録するので、押した直後に読むと2本目を数え損ねる。
    // hold は止める前に記録するので、ここまでに送っていれば必ず数えられる
    expect(api.requestsTo('PUT', `/api/question-sets/${SET.id}`)).toHaveLength(1);
    expect(saveButton()).toHaveFocus();
    expect(saveButton()).not.toHaveAttribute('aria-disabled');
  });

  it.each([
    ['保存する', saveButton],
    ['保存して一覧へ', saveAndListButton],
  ])('「%s」は、保存できなかったあとも、押したボタンにフォーカスが残る', async (_, button) => {
    const api = stubFakeApi({ questionSetDetails: [SET] });
    await openEditor();
    await screen.findByLabelText('問題セットの名前');
    api.expireSession();
    const { release } = api.hold('PUT', `/api/question-sets/${SET.id}`);
    button().focus();

    fireEvent.click(button());
    await screen.findByText('保存しています…');
    // jsdom は disabled 属性になってもフォーカスを外さないので、disabled 属性でないことも確かめる
    expect(button()).toHaveFocus();
    expect(button()).toHaveAttribute('aria-disabled', 'true');

    await act(async () => release());

    expect(await screen.findByText(/ログインが切れました/)).toBeInTheDocument();
    expect(button()).toHaveFocus();
  });
});
