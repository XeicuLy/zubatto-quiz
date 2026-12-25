import { createBrowserHistory, createMemoryHistory, type RouterHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CLOSE_CODES, type ServerMessage } from '@zubatto-quiz/protocol';
import { afterEach, describe, expect, it } from 'vitest';

import { createAppRouter } from '@/router';

import { stubFakeApi } from '../../../../test/fake-api';
import { FakeRoomServer } from '../../../../test/fake-room-server';
import { recordSounds } from '../../../../test/fake-sound';
import { liveRegion } from '../../../../test/live-region';

const ROOM_ID = 'a'.repeat(64);
const ROOM = { title: '内輪クイズ', questionCount: 10, phase: 'lobby', questionIndex: null } as const;
const TARO = { participantId: '6f1c1c2e-2b8a-4c55-9d5e-1a2b3c4d5e61', name: 'たろう' };

async function openHostPage(
  path = `/rooms/${ROOM_ID}/host`,
  sound = recordSounds(),
  history: RouterHistory = createMemoryHistory({ initialEntries: [path] }),
) {
  const server = new FakeRoomServer();
  const router = createAppRouter({
    history,
    createRoomSocket: server.createSocket,
    sound,
  });
  render(<RouterProvider router={router} />);
  await act(() => router.load());
  return { server, router, sound };
}

/** ホスト用の接続を開き、部屋の DO と同じく hostReady と participants を送る */
function acceptHost(server: FakeRoomServer, participants = [TARO]) {
  act(() => {
    server.latest.open();
    server.latest.emit({ type: 'hostReady', room: ROOM });
    server.latest.emit({ type: 'participants', participants });
  });
}

describe('ホストの待機画面の入口（F1・F3・ADR 0003）', () => {
  it('ホスト用の入口でつなぎ、参加用の URL と参加者を出す', async () => {
    stubFakeApi();
    const { server } = await openHostPage();

    expect(server.sockets).toHaveLength(1);
    expect(server.latest.url).toBe(`ws://localhost:3000/api/rooms/${ROOM_ID}/ws/host`);
    acceptHost(server);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('内輪クイズ');
    expect(screen.getByText(`http://localhost:3000/r/${ROOM_ID}`)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: /参加者/ })).toHaveTextContent('たろう');
  });

  // components/ui の部品は役割の色（bg-primary など）で塗り、.stage の中でだけ暗い面の値になる。
  // .stage がないと、操作バーの主のボタンが暗い帯の上に濃い青で出て見えなくなる
  it('画面全体を暗い面（.stage）に置き、部品の役割の色を暗い面の値にする', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    expect(screen.getByRole('heading', { level: 1 }).closest('.stage')).not.toBeNull();
    expect(screen.getByRole('button', { name: '第1問を出す' }).closest('.stage')).not.toBeNull();
  });

  it('タブのタイトルは画面の名前だけで、部屋の名前や ID は入れない（S3）', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('内輪クイズ');
    await waitFor(() => expect(document.title).toBe('部屋の進行 | ズバクイ'));
  });

  it('入室のたびに届く参加者一覧で、表示を置き換える（F3）', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server, []);

    act(() => server.latest.emit({ type: 'participants', participants: [TARO] }));

    expect(screen.getByRole('list', { name: /参加者/ })).toHaveTextContent('たろう');
  });

  it('hostReady が届くまでは、つないでいることを出し、どこにもないフォーカスをその文で拾う', async () => {
    stubFakeApi();
    await openHostPage();

    expect(screen.getByRole('main')).toHaveTextContent('部屋につないでいます');
    // 拾った文は読み上げソフトが読むので、読み上げ領域には渡さない（StatusScreen.test.tsx）
    expect(screen.getByText('部屋につないでいます…')).toHaveFocus();
    // 画面ごと現れるので role="status" を付けない
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('ログインしていなければ、ログイン画面へ移り、接続を開かない（S1）', async () => {
    stubFakeApi({ hostName: null });
    const { server, router } = await openHostPage();

    expect(router.state.location.pathname).toBe('/login');
    expect(server.sockets).toHaveLength(0);
  });

  it.each(['abc', 'A'.repeat(64)])(
    '部屋 ID の形が違う /rooms/%s/host は「ページが見つかりません」を出し、接続を開かない',
    async (roomId) => {
      const api = stubFakeApi();
      const { server } = await openHostPage(`/rooms/${roomId}/host`);

      expect(await screen.findByRole('heading', { level: 1, name: 'ページが見つかりません' })).toBeInTheDocument();
      expect(server.sockets).toHaveLength(0);
      // 形が違うと分かれば、ログインの確認より先に止める
      expect(api.received).toEqual([]);
    },
  );

  it('切れたら、画面を残したまま、つなぎ直していることを出す（A1）', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    act(() => server.latest.closeFromServer(1006));

    expect(screen.getByText(/つなぎ直しています/, { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('内輪クイズ');
    await waitFor(() =>
      expect(liveRegion('polite')).toHaveTextContent(
        '接続が切れました。つなぎ直しています。進行の操作は、つながってからできます',
      ),
    );

    // つなぎ直しは 250〜500ms 待ってから始まる
    await waitFor(() => expect(server.sockets).toHaveLength(2));
    acceptHost(server);

    await waitFor(() => expect(liveRegion('polite')).toHaveTextContent(/^つながりました$/));
  });

  it('部屋が終わったら、そう出す', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    act(() => server.latest.closeFromServer(CLOSE_CODES.room_ended));

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('この部屋は終わりました');
    expect(screen.getByRole('link', { name: '問題セットの一覧に戻る' })).toHaveAttribute('href', '/admin');
    await waitFor(() =>
      expect(liveRegion('assertive')).toHaveTextContent(
        'この部屋は終わりました。また遊ぶときは、問題セットの一覧から新しく部屋を作ってください。',
      ),
    );
  });

  it('ない部屋・他人の部屋なら「部屋が見つかりません」を出し、つなぎ直さない（S1）', async () => {
    stubFakeApi();
    const { server } = await openHostPage();

    // 部屋の DO は hostReady を送らずに閉じる
    act(() => {
      server.latest.open();
      server.latest.closeFromServer(CLOSE_CODES.room_not_found);
    });

    // 閉じた画面は、connectRoom がつなぎ直さずに止まった（closed）ときだけ出る。1006 なら「つなぎ直しています」になる
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('部屋が見つかりません');
    // 終わってから7日で片づいた部屋（S5）も、ない部屋と同じ code で閉じられる
    expect(screen.getByText(/終わってから時間がたった部屋も開けません/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '問題セットの一覧に戻る' })).toHaveAttribute('href', '/admin');
    expect(server.sockets).toHaveLength(1);
    await waitFor(() => expect(liveRegion('assertive')).toHaveTextContent(/^部屋が見つかりません。URL が正しいか/));
  });

  it('画面を離れたら接続を閉じる。部屋が開いているうちは、離れる前に確かめる（#337）', async () => {
    stubFakeApi();
    const { server, router } = await openHostPage();
    acceptHost(server);

    act(() => void router.navigate({ to: '/admin' }));
    fireEvent.click(await screen.findByRole('button', { name: '離れる' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    // 移った先の読み込みが終わってから、route の onLeave が閉じる
    await waitFor(() => expect(server.latest.readyState).toBe(WebSocket.CLOSED));
  });
});

describe('ホストの進行画面（T32）', () => {
  const ROOM_3 = { title: '内輪クイズ', questionCount: 3, phase: 'lobby', questionIndex: null } as const;
  const HANAKO = { participantId: '6f1c1c2e-2b8a-4c55-9d5e-1a2b3c4d5e62', name: 'はなこ' };

  async function openStartedRoom() {
    stubFakeApi();
    const { server } = await openHostPage();
    act(() => {
      server.latest.open();
      server.latest.emit({ type: 'hostReady', room: ROOM_3 });
      server.latest.emit({ type: 'participants', participants: [TARO, HANAKO] });
    });
    return server;
  }

  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('出題と受付開始を別々に送り、締切のあとを ①・②・③ の順に1段ずつ進める（F8・F14・F15）', async () => {
    const server = await openStartedRoom();
    const socket = server.latest;

    press('第1問を出す');
    act(() =>
      socket.emit({
        type: 'questionShown',
        questionId: 'q-1',
        questionIndex: 0,
        questionCount: 3,
        text: '部長の好きな食べ物は？',
        limitMs: 10_000,
      }),
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('部長の好きな食べ物は？');
    expect(screen.queryByRole('list', { name: '選択肢' })).not.toBeInTheDocument();

    press('受付を始める');
    act(() =>
      socket.emit({
        type: 'answeringStarted',
        questionId: 'q-1',
        choices: ['カレー', 'ラーメン'],
        limitMs: 10_000,
        remainingMs: 10_000,
      }),
    );
    expect(screen.getByRole('list', { name: '選択肢' })).toHaveTextContent('カレー');

    press('いま締め切る');
    act(() =>
      socket.emit({
        type: 'revealed',
        questionId: 'q-1',
        correctIndex: 1,
        choiceCounts: [1, 1],
        answeredCount: 2,
        participantCount: 2,
      }),
    );
    expect(screen.getByRole('list', { name: '回答の分布' })).toHaveTextContent('○ 正解');
    // ① からは ② にしか進めない
    expect(screen.queryByRole('button', { name: '第2問を出す' })).not.toBeInTheDocument();

    press('最速正解を発表する');
    act(() =>
      socket.emit({
        type: 'fastest',
        questionId: 'q-1',
        correctIndex: 1,
        fastest: [{ participantId: HANAKO.participantId, name: 'はなこ', elapsedMs: 1_020 }],
        correctCount: 1,
        answeredCount: 2,
        ranksHidden: true,
      }),
    );
    expect(screen.getByRole('region', { name: '最速正解の発表' })).toHaveTextContent('はなこ');
    // 3問の部屋の第1問は最後の2問ではないので、③ を出せる
    press('途中経過を出す');
    act(() =>
      socket.emit({
        type: 'standings',
        questionId: 'q-1',
        questionIndex: 0,
        participantCount: 2,
        entries: [
          { ...HANAKO, rank: 1, totalScore: 980, points: 980 },
          { ...TARO, rank: 2, totalScore: 0, points: 0 },
        ],
      }),
    );
    expect(screen.getByRole('table', { name: '途中経過' })).toHaveTextContent('はなこ');
    expect(screen.getByRole('button', { name: '第2問を出す' })).toBeInTheDocument();

    expect(socket.received).toEqual([
      { type: 'showQuestion', questionIndex: 0 },
      { type: 'startAnswering', questionIndex: 0 },
      { type: 'closeAnswering', questionIndex: 0 },
      { type: 'revealFastest', questionIndex: 0 },
      { type: 'showStandings', questionIndex: 0 },
    ]);
  });

  it('締切の前の問題を、確かめてからやり直す（A3）', async () => {
    const server = await openStartedRoom();
    act(() => {
      server.latest.emit({
        type: 'questionShown',
        questionId: 'q-1',
        questionIndex: 0,
        questionCount: 3,
        text: '部長の好きな食べ物は？',
        limitMs: 10_000,
      });
    });

    press('この問題をやり直す');
    press('やり直す');

    expect(server.latest.received).toEqual([{ type: 'retryQuestion', questionIndex: 0 }]);
  });

  it('つなぎ直しているあいだは、進行の操作を押せない（A1）', async () => {
    const server = await openStartedRoom();

    act(() => server.latest.closeFromServer(1006));

    expect(screen.getByRole('button', { name: '第1問を出す', hidden: true }).closest('[inert]')).not.toBeNull();
  });

  it('最終ランキングのあとに部屋を終えたら、最終ランキングを映したまま、操作の代わりに終わったことと一覧への道を出す（#97）', async () => {
    const server = await openStartedRoom();
    act(() =>
      server.latest.emit({
        type: 'finalRanking',
        questionCount: 3,
        entries: [
          { ...HANAKO, rank: 1, totalScore: 2900 },
          { ...TARO, rank: 2, totalScore: 2700 },
        ],
      }),
    );

    const winner = screen.getByRole('region', { name: '優勝' });

    act(() => server.latest.closeFromServer(CLOSE_CODES.room_ended));

    // 作り直さずに同じ要素を残す。作り直すと、投影している優勝のアニメーションがもう一度流れる
    expect(winner).toBeInTheDocument();
    expect(winner).toHaveTextContent('はなこ');
    expect(screen.getByText('この部屋は終わりました', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '問題セットの一覧に戻る' })).toHaveAttribute('href', '/admin');
    await waitFor(() => expect(liveRegion('assertive')).toHaveTextContent(/^この部屋は終わりました。/));
    // 帯は箱と中身が同時に現れるので、role="status" を付けずに読み上げ領域に任せる
    expect(screen.queryByRole('status')).toBeNull();
    // 接続は閉じたので、どの操作も送れない。押せないボタンは並べない
    expect(screen.queryByRole('button', { hidden: true })).toBeNull();
  });

  it('問題の途中で部屋を終えたら、映していた問題の代わりに終わったことを出す（#97）', async () => {
    const server = await openStartedRoom();
    act(() =>
      server.latest.emit({
        type: 'questionShown',
        questionId: 'q-1',
        questionIndex: 0,
        questionCount: 3,
        text: '部長の好きな食べ物は？',
        limitMs: 10_000,
      }),
    );

    act(() => server.latest.closeFromServer(CLOSE_CODES.room_ended));

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('この部屋は終わりました');
    expect(screen.queryByText('部長の好きな食べ物は？')).toBeNull();
    expect(screen.getByRole('link', { name: '問題セットの一覧に戻る' })).toHaveAttribute('href', '/admin');
  });
});

describe('ホストの操作のあとのフォーカス', () => {
  const QUESTION_SHOWN: ServerMessage = {
    type: 'questionShown',
    questionId: 'q-0',
    questionIndex: 0,
    questionCount: 10,
    text: '日本一高い山は？',
    limitMs: 10_000,
  };
  const ANSWERING_STARTED: ServerMessage = {
    type: 'answeringStarted',
    questionId: 'q-0',
    choices: ['富士山', '北岳'],
    limitMs: 10_000,
    remainingMs: 10_000,
  };

  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('押した操作で段階が進んだら、押したボタンと一緒に消えたフォーカスを、新しい段階の見出しへ移す', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    press('第1問を出す');
    act(() => server.latest.emit(QUESTION_SHOWN));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: '日本一高い山は？' }));

    press('受付を始める');
    act(() => server.latest.emit(ANSWERING_STARTED));
    // 受付中の見出しは、出題の見出しとは別の要素になる
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: '日本一高い山は？' }));
  });

  it('受付中のやり直しを確かめて送ったら、出題に戻った見出しへフォーカスを移す（A3）', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);
    act(() => {
      server.latest.emit(QUESTION_SHOWN);
      server.latest.emit(ANSWERING_STARTED);
    });

    press('この問題をやり直す');
    press('やり直す');
    act(() => server.latest.emit(QUESTION_SHOWN));

    expect(screen.queryByRole('list', { name: '選択肢' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: '日本一高い山は？' }));
  });

  it('アラームの締切や別のタブの操作で進んだときは、フォーカスを動かさない', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    // 別のタブが出題した
    act(() => server.latest.emit(QUESTION_SHOWN));
    expect(document.activeElement).toBe(document.body);

    press('受付を始める');
    act(() => server.latest.emit(ANSWERING_STARTED));
    // 部屋の DO のアラームが締め切った
    act(() =>
      server.latest.emit({
        type: 'revealed',
        questionId: 'q-0',
        correctIndex: 0,
        choiceCounts: [0, 0],
        answeredCount: 0,
        participantCount: 1,
      }),
    );
    expect(document.activeElement).toBe(document.body);
  });

  it('返事の前に続けて送った操作も、段階が届くたびにその見出しへフォーカスを移す', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);
    act(() => {
      server.latest.emit(QUESTION_SHOWN);
      server.latest.emit(ANSWERING_STARTED);
      server.latest.emit({
        type: 'revealed',
        questionId: 'q-0',
        correctIndex: 0,
        choiceCounts: [1, 0],
        answeredCount: 1,
        participantCount: 1,
      });
      server.latest.emit({
        type: 'fastest',
        questionId: 'q-0',
        correctIndex: 0,
        fastest: [{ ...TARO, elapsedMs: 1_020 }],
        correctCount: 1,
        answeredCount: 1,
        ranksHidden: false,
        biggestClimber: null,
      });
    });

    // ② のあとの帯は、返事が来るまで作り直されないので、両方押せる
    press('途中経過を出す');
    press('第2問を出す');
    act(() =>
      server.latest.emit({
        type: 'standings',
        questionId: 'q-0',
        questionIndex: 0,
        participantCount: 1,
        entries: [{ ...TARO, rank: 1, totalScore: 980, points: 980 }],
      }),
    );
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: '途中経過（第1問まで）' }));

    act(() => server.latest.emit({ ...QUESTION_SHOWN, questionId: 'q-1', questionIndex: 1, text: '日本一長い川は？' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: '日本一長い川は？' }));
  });

  it('送った操作が断られ、先に別の段階へ移ったときは、フォーカスを動かさない（A3）', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);
    act(() => {
      server.latest.emit(QUESTION_SHOWN);
      server.latest.emit(ANSWERING_STARTED);
    });

    press('この問題をやり直す');
    press('やり直す');
    // 締切を過ぎていて、部屋の DO は先に締め切って ① を配り、やり直しを断る
    act(() => {
      server.latest.emit({
        type: 'revealed',
        questionId: 'q-0',
        correctIndex: 0,
        choiceCounts: [0, 0],
        answeredCount: 0,
        participantCount: 1,
      });
      server.latest.emit({ type: 'error', code: 'invalid_state' });
    });

    expect(screen.getByRole('heading', { level: 1, name: '日本一高い山は？' })).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
  });

  it('送ったあと返事の前に切れたら、つなぎ直して段階が変わっていても、フォーカスを動かさない', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    press('第1問を出す');
    act(() => server.latest.closeFromServer(1006));
    // つなぎ直しは 250〜500ms 待ってから始まる
    await waitFor(() => expect(server.sockets).toHaveLength(2));
    // 送った操作か別のタブの操作かは、つなぎ直したあとの要約からは分からない
    act(() => {
      server.latest.open();
      server.latest.emit({ type: 'hostReady', room: { ...ROOM, phase: 'question', questionIndex: 0 } });
      server.latest.emit(QUESTION_SHOWN);
    });

    expect(screen.getByRole('heading', { level: 1, name: '日本一高い山は？' })).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
  });

  it('最終ランキングを出したら、見出しへフォーカスを移し、右に出る「部屋を終える」へは移さない', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    // 10問の部屋の最後の問題の ② のあとから始める
    act(() => {
      server.latest.open();
      server.latest.emit({ type: 'hostReady', room: { ...ROOM, phase: 'fastest', questionIndex: 9 } });
      server.latest.emit({ type: 'participants', participants: [TARO] });
    });

    press('最終ランキングを出す');
    act(() =>
      server.latest.emit({
        type: 'finalRanking',
        questionCount: 10,
        entries: [{ ...TARO, rank: 1, totalScore: 9000 }],
      }),
    );

    // ほかの段階と同じく見出しへ移す。主ボタンへ移すと、続けて押した Enter で終える確かめが開いてしまう
    expect(screen.getByRole('button', { name: '部屋を終える' })).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: '最終ランキング' }));
  });

  /** 「部屋を終える」を押して確かめ、部屋の DO と同じく endRoom を受けたら room_ended で閉じる */
  function endRoom(server: FakeRoomServer, opener: HTMLElement) {
    opener.focus();
    fireEvent.click(opener);
    const confirm = screen.getByRole('button', { name: '部屋を終える' });
    confirm.focus();
    fireEvent.click(confirm);
    expect(server.latest.received.at(-1)).toEqual({ type: 'endRoom' });
    act(() => server.latest.closeFromServer(CLOSE_CODES.room_ended));
  }

  // 押した確かめのボタンは、操作の帯ごと消え、フォーカスが body へ落ちる（#331）。何が起きたかを先に読めるよう、終わったことの文で拾う
  it('問題の途中で部屋を終えたら、消えた帯にあったフォーカスを、終わったことの見出しで拾う', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    acceptHost(server);

    endRoom(server, screen.getByRole('button', { name: '部屋を終える' }));

    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'この部屋は終わりました' }));
  });

  it('最終ランキングのあとに部屋を終えたら、消えた帯にあったフォーカスを、代わりの帯の終わったことの文で拾う', async () => {
    stubFakeApi();
    const { server } = await openHostPage();
    act(() => {
      server.latest.open();
      server.latest.emit({ type: 'hostReady', room: { ...ROOM, phase: 'final', questionIndex: 9 } });
      server.latest.emit({ type: 'participants', participants: [TARO] });
      server.latest.emit({
        type: 'finalRanking',
        questionCount: 10,
        entries: [{ ...TARO, rank: 1, totalScore: 9000 }],
      });
    });

    endRoom(server, screen.getByRole('button', { name: '部屋を終える' }));

    expect(document.activeElement).toBe(screen.getByText('この部屋は終わりました', { selector: 'p' }));
  });
});

describe('効果音（F18）', () => {
  it('出題が届くと出題の音を鳴らし、進行の帯から音を消せる', async () => {
    stubFakeApi();
    const { server, sound } = await openHostPage();
    acceptHost(server);

    act(() =>
      server.latest.emit({
        type: 'questionShown',
        questionId: 'q-0',
        questionIndex: 0,
        questionCount: 10,
        text: '日本一高い山は？',
        limitMs: 10_000,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: '音を止める' }));

    expect(sound.cues).toEqual(['question']);
    expect(sound.muted).toEqual([true]);
  });
});

describe('進行の画面を離れるとき（#337・ADR 0018）', () => {
  const HOST_PATH = `/rooms/${ROOM_ID}/host`;

  /**
   * 一覧から部屋を作って移ってきた形にする。戻ると一覧へ出る。
   * ブラウザの「戻る」は、TanStack Router がブラウザの履歴の popstate の中で止めるので、メモリの履歴では止まらない。jsdom の履歴を使う。
   * 進行の画面へは、TanStack の履歴の push で移る。pushState で直に積むと、どちらの項目にも TanStack の番号が付かず（どちらも0）、
   * 止めた「戻る」を取り消すときに go(0) になって、ブラウザの履歴の位置が戻らない
   */
  const fromList = () => {
    window.history.replaceState(null, '', '/admin');
    const history = createBrowserHistory();
    history.push(HOST_PATH);
    history.flush();
    return history;
  };

  /** ブラウザの「戻る」を押す */
  const pressBack = () => act(() => window.history.back());

  const leaveDialog = () => screen.findByRole('alertdialog', { name: '部屋の進行を離れます' });

  afterEach(() => {
    // ブラウザの履歴のテストが、jsdom の URL を替える
    window.history.replaceState(null, '', '/');
  });

  it('つながっているあいだに「戻る」を押すと、操作の帯の場所で確かめ、「進行に戻る」にフォーカスする', async () => {
    stubFakeApi();
    const { server, router } = await openHostPage(HOST_PATH, recordSounds(), fromList());
    acceptHost(server);

    pressBack();

    const dialog = await leaveDialog();
    expect(dialog).toHaveAccessibleDescription(
      '部屋は開いたまま残り、回答者は待ち続けます。問題セットの一覧の「進行中の部屋」から戻れます。',
    );
    expect(within(dialog).getByRole('button', { name: '進行に戻る' })).toHaveFocus();
    // 確かめているあいだは、進行の操作を出さない
    expect(screen.queryByRole('button', { name: '第1問を出す' })).toBeNull();
    expect(router.state.location.pathname).toBe(HOST_PATH);
  });

  it('「進行に戻る」なら、画面に留まって操作の帯を戻し、見出しへフォーカスする。接続は閉じない', async () => {
    stubFakeApi();
    const { server, router } = await openHostPage(HOST_PATH, recordSounds(), fromList());
    acceptHost(server);
    pressBack();

    fireEvent.click(within(await leaveDialog()).getByRole('button', { name: '進行に戻る' }));

    expect(await screen.findByRole('button', { name: '第1問を出す' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '内輪クイズ' })).toHaveFocus();
    expect(router.state.location.pathname).toBe(HOST_PATH);
    // ブラウザの履歴の位置も、進行の画面へ戻っている
    await waitFor(() => expect(window.location.pathname).toBe(HOST_PATH));
    expect(server.latest.readyState).toBe(WebSocket.OPEN);
  });

  it('「離れる」なら一覧へ移り、接続を閉じる', async () => {
    stubFakeApi();
    const { server, router } = await openHostPage(HOST_PATH, recordSounds(), fromList());
    acceptHost(server);
    pressBack();

    fireEvent.click(within(await leaveDialog()).getByRole('button', { name: '離れる' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(window.location.pathname).toBe('/admin');
    await waitFor(() => expect(server.latest.readyState).toBe(WebSocket.CLOSED));
  });

  it('最終ランキングで確かめているあいだに、別のタブで部屋が終わったら、確かめを閉じて終わったことの帯を出す', async () => {
    stubFakeApi();
    const { server, router } = await openHostPage(HOST_PATH, recordSounds(), fromList());
    act(() => {
      server.latest.open();
      server.latest.emit({ type: 'hostReady', room: { ...ROOM, phase: 'final', questionIndex: 9 } });
      server.latest.emit({ type: 'participants', participants: [TARO] });
      server.latest.emit({
        type: 'finalRanking',
        questionCount: 10,
        entries: [{ ...TARO, rank: 1, totalScore: 1000 }],
      });
    });
    pressBack();
    await leaveDialog();

    // 最終ランキングのあとに終わると、HostConnectionNotice は画面を作り直さずに残す。止めていた移動も、ここで取り消す
    act(() => server.latest.closeFromServer(CLOSE_CODES.room_ended));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText('この部屋は終わりました', { selector: 'p' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(HOST_PATH);
    // 終わったあとは止めないので、一覧へのリンクでそのまま離れられる
    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
  });

  it('確かめているあいだに接続が切れて画面が作り直されたら、止めていた移動を取り消し、進行の画面に留まる', async () => {
    stubFakeApi();
    const { server, router } = await openHostPage(HOST_PATH, recordSounds(), fromList());
    acceptHost(server);
    pressBack();
    await leaveDialog();

    // つなぎ直しに入ると、HostConnectionNotice の木の形が変わり、確かめを出していた画面ごと作り直される
    act(() => server.latest.closeFromServer(1006));

    await waitFor(() => expect(window.location.pathname).toBe(HOST_PATH));
    expect(router.state.location.pathname).toBe(HOST_PATH);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('部屋が終わったあとは、確かめずに一覧へ戻れる', async () => {
    stubFakeApi();
    const { server, router } = await openHostPage(HOST_PATH, recordSounds(), fromList());
    acceptHost(server);
    act(() => server.latest.closeFromServer(CLOSE_CODES.room_ended));

    fireEvent.click(screen.getByRole('link', { name: '問題セットの一覧に戻る' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('つながる前は止めない。確かめの帯を出す場所がまだ無いため', async () => {
    stubFakeApi();
    const { router } = await openHostPage(HOST_PATH, recordSounds(), fromList());

    pressBack();

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
  });

  it('タブを閉じる・読み込み直すときは、つながっているあいだだけブラウザの確かめを出す（beforeunload）', async () => {
    stubFakeApi();
    const { server } = await openHostPage(HOST_PATH, recordSounds(), fromList());
    acceptHost(server);
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    await waitFor(() => expect(unload()).toBe(true));

    act(() => server.latest.closeFromServer(CLOSE_CODES.room_ended));
    await waitFor(() => expect(unload()).toBe(false));
  });
});
