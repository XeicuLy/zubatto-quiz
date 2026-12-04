import type { Answer, CloseReason } from '@zubatto-quiz/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { connectRoom, playerHello, type RoomClient, type RoomSocket } from '@/realtime/client';
import { createRoomStore, type RoomStore } from '@/realtime/room-store';
import { createSoundCues } from '@/shared/sound/sound-cues';
import type { SoundPlayer } from '@/shared/sound/sound-player';

import { clearToken, createToken, loadToken, saveToken } from './token-storage';

/**
 * 回答者の画面の、部屋ごとの操作役。route の loader が部屋に入るときに1つ作り、
 * onEnter で resumeSaved を、onLeave で leave を呼ぶ。名前の入力の「参加する」は join を呼ぶ。
 * 接続の開け閉めを描画（useEffect）ではなく、画面の移動と押した操作に結びつける
 */

/** 名前の入力に戻したときに出す理由 */
export type JoinNotice = 'name_taken' | 'resume_failed';

/**
 * 秘密を消して入り直す理由。これ以外の閉じ方は、部屋の中の画面のまま ConnectionNotice が出す。
 * 部屋が終わったときは、入り直さなくても秘密を消す（closed）
 */
export type Rejection = JoinNotice | 'room_full' | 'room_not_found' | 'room_ended';

export type PlayerEntry =
  /** 名前の入力。name は入れ直すときに残しておく前回の名前 */
  | { screen: 'form'; notice: JoinNotice | null; name: string }
  /**
   * 接続を開いたあと。入り直すたびに部屋の store を作り直す。
   * name は join で入れた名前で、resume で入ったときは null（resumed で届く名前を使う）。
   * persisted が false なら、秘密を保存できなかったので、読み込み直すと戻れない
   */
  | { screen: 'room'; room: RoomStore; name: string | null; persisted: boolean }
  /** 部屋が満員（SC1）。参加者は抜けないので、入れ直しても通らない */
  | { screen: 'full' }
  /** 部屋がない。URL の打ち間違いなどで、入れ直しても通らない */
  | { screen: 'not_found' }
  /**
   * 入る前に部屋が終わっていた（join を room_ended で断られた）。参加していない人なので、遊んだ人むけの文は出さない。
   * 入ったあとに終わったときと、終わったあとに resume した人は、部屋の中の画面のまま ConnectionNotice が出す
   */
  | { screen: 'ended' };

export interface PlayerRoom {
  readonly store: StoreApi<{ entry: PlayerEntry }>;
  /** 名前を入れて入室する。秘密を作って保存してから接続を開く */
  join(name: string): void;
  /** 保存した秘密があれば、名前を聞かずに resume で入る */
  resumeSaved(): void;
  /**
   * 回答を送る（F10）。接続が開いていなければ送らずに false を返す。
   * 1問に1回だけ送るのは画面（QuestionView）の役目で、部屋の DO も2回目を already_answered で断る
   */
  answer(answer: Omit<Answer, 'type'>): boolean;
  /** 部屋を離れる。接続を閉じ、もうつなぎ直さない */
  leave(): void;
}

export interface PlayerRoomOptions {
  roomId: string;
  url: string;
  /** テストで偽のソケットに替える */
  createSocket?: (url: string) => RoomSocket;
  /** 効果音（F18）。省くと鳴らさない */
  sound?: SoundPlayer;
}

export function createPlayerRoom({ roomId, url, createSocket, sound }: PlayerRoomOptions): PlayerRoom {
  const store = createStore<{ entry: PlayerEntry }>()(() => ({ entry: { screen: 'form', notice: null, name: '' } }));
  let client: RoomClient | undefined;

  function connect(token: string, name: string | undefined, persisted: boolean) {
    client?.close();
    const room = createRoomStore();
    const { receive, connectionChanged } = room.getState();
    const cues = createSoundCues();
    client = connectRoom({
      url,
      createSocket,
      hello: playerHello({ name, token }),
      onMessage: (message) => {
        receive(message);
        sound?.play(cues.next(message));
      },
      onStatus: (status, closeCode) => {
        connectionChanged(status, closeCode);
        if (status === 'closed') {
          const { closeReason, room: snapshot } = room.getState();
          // join を送り、まだ joined を受け取っていない。resume で入る人は、入った人なので含めない
          const joinPending = name !== undefined && snapshot === null;
          closed(closeReason, joinPending, name ?? '');
        }
      },
    });
    store.setState({ entry: { screen: 'room', room, name: name ?? null, persisted } });
  }

  /**
   * つなぎ直さずに閉じたときに、秘密を消すかと、入口の画面に移すかを決める。
   * 断られた秘密は部屋の DO に行がない（か、もう使えない）ので消し、入り直してもらう（ADR 0004）。
   * 部屋が終わったら、どの段階で閉じても秘密はもう使えない（resume も room_ended で閉じられる）。
   * 共用の端末に入った部屋の記録を残さないよう消すが、画面は部屋の中のまま、手元の結果と終わりの知らせを残す（#338）
   */
  function closed(reason: CloseReason | null, joinPending: boolean, name: string) {
    const rejection = rejectionOf(reason, { joinPending });
    if (rejection !== null || reason === 'room_ended') {
      clearToken(roomId);
    }
    if (rejection === null) {
      return;
    }
    client = undefined;
    store.setState({ entry: entryAfter(rejection, name) });
  }

  return {
    store,
    join(name) {
      const token = createToken();
      // 送る前に保存する。join の返事が届く前に切れても、この秘密の resume で戻れる
      const persisted = saveToken(roomId, token);
      connect(token, name, persisted);
    },
    resumeSaved() {
      const token = loadToken(roomId);
      if (token !== null) {
        connect(token, undefined, true);
      }
    },
    answer(answer) {
      return client?.send({ type: 'answer', ...answer }) ?? false;
    },
    leave() {
      client?.close();
      client = undefined;
    },
  };
}

/**
 * 閉じた理由のうち、秘密を消して入り直してもらうものを返す。ほかは null。
 * connectRoom がつなぎ直さずに閉じたときだけ呼ばれる（つなぎ直す join_timeout・connection_limit はここに来ない）。
 * joinPending は、join を送ってまだ joined を受け取っていないこと
 */
export function rejectionOf(reason: CloseReason | null, { joinPending }: { joinPending: boolean }): Rejection | null {
  // どれも部屋の DO に使える行がない秘密。かぶりと満員では行が作られず、resume_failed では合う行がないか期限切れ、
  // room_not_found では部屋そのものがない
  if (reason === 'name_taken' || reason === 'resume_failed' || reason === 'room_full' || reason === 'room_not_found') {
    return reason;
  }
  // 終わった部屋への join も、満員と同じく行が作られない。残すと、読み込み直したときに resume で入った人と見分けられない。
  // 入ったあとに終わったときと resume のときは、遊んだ人なので部屋の画面にとどめる（秘密は closed が消す）
  if (reason === 'room_ended' && joinPending) {
    return reason;
  }
  // replaced は別のタブが同じ秘密で使っているので、消すとそのタブが読み込み直したときに戻れなくなる
  return null;
}

/**
 * 断られた理由から、次に出す画面を決める。秘密はもう消してある。
 *
 * - 名前を変えれば通るかもしれない理由（name_taken・resume_failed）は、名前の入力に戻す。name は入力欄に残す前回の名前
 * - 入れ直しても通らない理由（room_full・room_not_found・room_ended）は、それぞれの画面にして止める
 */
export function entryAfter(rejection: Rejection, name: string): PlayerEntry {
  switch (rejection) {
    case 'name_taken':
    case 'resume_failed':
      return { screen: 'form', notice: rejection, name };
    case 'room_full':
      return { screen: 'full' };
    case 'room_not_found':
      return { screen: 'not_found' };
    case 'room_ended':
      return { screen: 'ended' };
  }
}
