import { CLOSE_CODES, type CloseReason } from '@zubatto-quiz/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeRoomServer } from '../../../test/fake-room-server';
import { recordSounds } from '../../../test/fake-sound';
import { createPlayerRoom, entryAfter, rejectionOf, type PlayerEntry, type Rejection } from './player-room';
import { createToken, loadToken, saveToken, tokenKey } from './token-storage';

const ROOM_ID = 'a'.repeat(64);
const URL = `ws://localhost/api/rooms/${ROOM_ID}/ws/play`;
const ROOM = { title: 'テスト', questionCount: 3, phase: 'lobby', questionIndex: null } as const;
const PARTICIPANT_ID = '6f1c1c2e-2b8a-4c55-9d5e-1a2b3c4d5e6f';

function setup() {
  const server = new FakeRoomServer();
  const player = createPlayerRoom({ roomId: ROOM_ID, url: URL, createSocket: server.createSocket });
  const entry = () => player.store.getState().entry;
  return { server, player, entry };
}

/** 部屋の中の画面のときだけ、その store を返す */
function roomOf(entry: PlayerEntry) {
  if (entry.screen !== 'room') {
    throw new Error(`部屋の中の画面ではない: ${entry.screen}`);
  }
  return entry;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('入室（F2・ADR 0004）', () => {
  it('保存した秘密がなければ、名前の入力から始め、接続を開かない', () => {
    const { server, player, entry } = setup();

    player.resumeSaved();

    expect(entry()).toEqual({ screen: 'form', notice: null, name: '' });
    expect(server.sockets).toHaveLength(0);
  });

  it('名前を入れたら、秘密を保存してから接続を開き、join で送る', () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    const token = loadToken(ROOM_ID);
    server.latest.open();

    expect(token).not.toBeNull();
    expect(server.sockets).toHaveLength(1);
    expect(server.latest.received).toEqual([{ type: 'join', name: 'たろう', token }]);
    expect(entry()).toMatchObject({ screen: 'room', name: 'たろう', persisted: true });
  });

  it('保存した秘密があれば、名前を聞かずに resume で入る', () => {
    const token = createToken();
    saveToken(ROOM_ID, token);
    const { server, player, entry } = setup();

    player.resumeSaved();
    server.latest.open();

    expect(server.latest.received).toEqual([{ type: 'resume', token }]);
    expect(entry()).toMatchObject({ screen: 'room', name: null, persisted: true });
  });

  it('届いたメッセージを部屋の store に写す', () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    server.latest.open();
    server.latest.emit({ type: 'joined', participantId: PARTICIPANT_ID, room: ROOM });
    server.latest.emit({ type: 'participants', participants: [{ participantId: PARTICIPANT_ID, name: 'たろう' }] });

    const room = roomOf(entry()).room.getState();
    expect(room.room).toEqual(ROOM);
    expect(room.participants).toEqual([{ participantId: PARTICIPANT_ID, name: 'たろう' }]);
  });

  it('join の返事の前に切れても、同じ秘密の resume でつなぎ直す', async () => {
    const { server, player } = setup();

    player.join('たろう');
    const token = loadToken(ROOM_ID);
    server.latest.open();
    server.latest.closeFromServer(1006);
    await vi.runOnlyPendingTimersAsync();
    server.latest.open();

    expect(server.sockets).toHaveLength(2);
    expect(server.latest.received).toEqual([{ type: 'resume', token }]);
  });
});

describe('断られたとき（ADR 0004）', () => {
  it('resume に失敗したら、秘密を消して名前の入力に戻り、つなぎ直さない', async () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    server.latest.open();
    server.latest.closeFromServer(1006);
    await vi.runOnlyPendingTimersAsync();
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.resume_failed);
    await vi.runOnlyPendingTimersAsync();

    expect(loadToken(ROOM_ID)).toBeNull();
    expect(entry()).toEqual({ screen: 'form', notice: 'resume_failed', name: 'たろう' });
    expect(server.sockets).toHaveLength(2);
  });

  it('名前がかぶったら、秘密を消して名前の入力に戻る。入れ直すと新しい秘密で join する', () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    const first = loadToken(ROOM_ID);
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.name_taken);

    expect(loadToken(ROOM_ID)).toBeNull();
    expect(entry()).toEqual({ screen: 'form', notice: 'name_taken', name: 'たろう' });

    player.join('じろう');
    server.latest.open();

    const second = loadToken(ROOM_ID);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(server.latest.received).toEqual([{ type: 'join', name: 'じろう', token: second }]);
    // 入り直すたびに、部屋の store も新しくなる
    expect(roomOf(entry()).room.getState().connection).toBe('open');
  });

  it('満員なら、秘密を消して満員の画面にする', () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.room_full);

    expect(loadToken(ROOM_ID)).toBeNull();
    expect(entry()).toEqual({ screen: 'full' });
  });

  it('部屋がなければ、秘密を消して「部屋が見つかりません」の画面にし、つなぎ直さない', async () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.room_not_found);
    await vi.runOnlyPendingTimersAsync();

    expect(loadToken(ROOM_ID)).toBeNull();
    expect(entry()).toEqual({ screen: 'not_found' });
    expect(server.sockets).toHaveLength(1);
  });

  it('参加する前に部屋が終わっていたら、秘密を消して「終わった部屋」の画面にし、つなぎ直さない', async () => {
    const { server, player, entry } = setup();

    // 部屋の DO は、終わった部屋への join を、行を作らずに room_ended で閉じる
    player.join('たろう');
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.room_ended);
    await vi.runOnlyPendingTimersAsync();

    expect(loadToken(ROOM_ID)).toBeNull();
    expect(entry()).toEqual({ screen: 'ended' });
    expect(server.sockets).toHaveLength(1);
  });

  it('入ったあとに部屋が終わったら、秘密を消し、部屋の中の画面のまま理由と結果を残す（Z9）', async () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    server.latest.open();
    server.latest.emit({ type: 'joined', participantId: PARTICIPANT_ID, room: ROOM });
    expect(localStorage.getItem(tokenKey(ROOM_ID))).not.toBeNull();
    server.latest.closeFromServer(CLOSE_CODES.room_ended);
    await vi.runOnlyPendingTimersAsync();

    // 秘密はもう使えない（resume も room_ended で閉じられる）ので、共用の端末に入った部屋の記録を残さない
    expect(localStorage.getItem(tokenKey(ROOM_ID))).toBeNull();
    // 画面は #338 の形のまま。終わったときに手元にあった部屋の store を使い続ける
    const room = roomOf(entry()).room.getState();
    expect(room.connection).toBe('closed');
    expect(room.closeReason).toBe('room_ended');
    expect(room.room).not.toBeNull();
    expect(server.sockets).toHaveLength(1);
  });

  it('終わった部屋に resume で入ろうとしたら、秘密を消し、部屋の中の画面のまま理由を残す（Z9）', async () => {
    saveToken(ROOM_ID, createToken());
    const { server, player, entry } = setup();

    // 終わったときにつながっていなかった参加者の読み込み直し。秘密を持っているのは、入れた人だけ
    player.resumeSaved();
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.room_ended);
    await vi.runOnlyPendingTimersAsync();

    expect(localStorage.getItem(tokenKey(ROOM_ID))).toBeNull();
    // 遊んだ人むけの not_entered の画面（ConnectionNotice）を出すため、ended の画面には移さない
    const room = roomOf(entry()).room.getState();
    expect(room.closeReason).toBe('room_ended');
    expect(server.sockets).toHaveLength(1);
  });

  it('別のタブで開かれたら、部屋の中の画面のまま理由を残し、秘密も残してつなぎ直さない', async () => {
    const { server, player, entry } = setup();

    player.join('たろう');
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.replaced);
    await vi.runOnlyPendingTimersAsync();

    const room = roomOf(entry()).room.getState();
    expect(room.connection).toBe('closed');
    expect(room.closeReason).toBe('replaced');
    expect(loadToken(ROOM_ID)).not.toBeNull();
    expect(server.sockets).toHaveLength(1);
  });
});

describe('閉じた理由のうち、秘密を消して入り直すもの', () => {
  it.each<[CloseReason | null, ReturnType<typeof rejectionOf>]>([
    ['name_taken', 'name_taken'],
    ['resume_failed', 'resume_failed'],
    ['room_full', 'room_full'],
    ['room_not_found', 'room_not_found'],
    ['replaced', null],
    ['room_ended', null],
    ['join_timeout', null],
    ['connection_limit', null],
    // 違反で閉じた接続も、参加者の行は残っている。秘密を残し、読み込み直したら resume で戻れるようにする
    ['message_violation', null],
    [null, null],
  ])('入ったあと・resume のとき、%s → %s', (reason, expected) => {
    expect(rejectionOf(reason, { joinPending: false })).toBe(expected);
  });

  it.each<[CloseReason | null, ReturnType<typeof rejectionOf>]>([
    ['room_ended', 'room_ended'],
    ['name_taken', 'name_taken'],
    ['replaced', null],
    // join が届く前に閉じていれば、読み込み直したときの resume が resume_failed になり、名前の入力に戻る
    ['message_violation', null],
    [null, null],
  ])('join の返事を待っているとき、%s → %s', (reason, expected) => {
    expect(rejectionOf(reason, { joinPending: true })).toBe(expected);
  });
});

describe('断られた理由から次の画面を決める', () => {
  it.each<[Rejection, PlayerEntry]>([
    ['name_taken', { screen: 'form', notice: 'name_taken', name: 'たろう' }],
    ['resume_failed', { screen: 'form', notice: 'resume_failed', name: 'たろう' }],
    ['room_full', { screen: 'full' }],
    ['room_not_found', { screen: 'not_found' }],
    ['room_ended', { screen: 'ended' }],
  ])('%s → %o', (rejection, expected) => {
    expect(entryAfter(rejection, 'たろう')).toEqual(expected);
  });
});

describe('localStorage が使えないとき', () => {
  it('保存できなくても入室し、保存できなかったことを残す', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    const { server, player, entry } = setup();

    player.join('たろう');
    server.latest.open();

    expect(server.latest.received).toMatchObject([{ type: 'join', name: 'たろう' }]);
    expect(entry()).toMatchObject({ screen: 'room', persisted: false });
  });
});

describe('秘密を外に出さない（ADR 0004）', () => {
  it('接続の URL にもログにも秘密が出ない', () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const { server, player } = setup();

    player.join('たろう');
    const token = loadToken(ROOM_ID)!;
    server.latest.open();
    server.latest.closeFromServer(CLOSE_CODES.name_taken);

    expect(server.sockets.map((socket) => socket.url)).toEqual([URL]);
    for (const log of logs) {
      expect(JSON.stringify(log.mock.calls)).not.toContain(token);
    }
  });
});

describe('回答を送る（F10・P2）', () => {
  const ANSWER = { questionId: 'q-1', choiceIndex: 2, elapsedMs: 1234 };

  it('開いた接続に answer を送り、送れたら true を返す', () => {
    const { server, player } = setup();

    player.join('たろう');
    server.latest.open();

    expect(player.answer(ANSWER)).toBe(true);
    expect(server.latest.received.at(-1)).toEqual({ type: 'answer', ...ANSWER });
  });

  it('接続が開いていなければ送らずに false を返す', () => {
    const { server, player } = setup();

    expect(player.answer(ANSWER)).toBe(false);
    player.join('たろう');
    expect(player.answer(ANSWER)).toBe(false);
    server.latest.open();
    server.latest.closeFromServer(1006);
    expect(player.answer(ANSWER)).toBe(false);

    expect(server.latest.received).toEqual([expect.objectContaining({ type: 'join' })]);
  });
});

describe('部屋を離れるとき', () => {
  it('接続を閉じ、もうつなぎ直さない', async () => {
    const { server, player } = setup();

    player.join('たろう');
    server.latest.open();
    player.leave();
    await vi.runOnlyPendingTimersAsync();

    expect(server.latest.readyState).toBe(WebSocket.CLOSED);
    expect(server.sockets).toHaveLength(1);
  });
});

describe('効果音（F18）', () => {
  it('出題で出題の音を、自分の結果で締切と正誤の音を鳴らす', () => {
    const server = new FakeRoomServer();
    const sound = recordSounds();
    const player = createPlayerRoom({ roomId: ROOM_ID, url: URL, createSocket: server.createSocket, sound });

    player.join('たろう');
    server.latest.open();
    server.latest.emit({ type: 'joined', participantId: PARTICIPANT_ID, room: ROOM });
    server.latest.emit({
      type: 'questionShown',
      questionId: 'q-0',
      questionIndex: 0,
      questionCount: 3,
      text: '問題',
      limitMs: 10_000,
    });
    server.latest.emit({
      type: 'myResult',
      questionId: 'q-0',
      correctIndex: 1,
      answer: { choiceIndex: 0, elapsedMs: 2_000 },
      correct: false,
      points: 0,
      bonusPoints: 0,
      totalScore: 0,
      remainingMaxPoints: 2_400,
      position: { kind: 'leader', rankUp: 0, leadOverNext: null },
    });

    expect(sound.cues).toEqual(['question', 'closed', 'incorrect']);
  });
});
