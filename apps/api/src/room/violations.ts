import { CLOSE_CODES } from '@zubatto-quiz/protocol';

// 接続ごとの違反を数え、送り続ける接続を閉じる。
// 開いた接続のメッセージは Worker を通らないので、http/throttle.ts では数えられず、ここでしか止められない。
// 数はメモリにだけ持つ。SQLite や attachment に書くと、守りたい無料枠を数えるたびに使う。
// DO が休止すると数え直しになるが、休止するのは要求が途切れたときだけなので、送り続ける相手には効く

/** 壊れたメッセージ（JSON として読めない、仕様に合わない）を、この回数送った接続を閉じる。1回の誤りでは閉じない */
export const MAX_INVALID_MESSAGES = 5;

/** 多すぎるメッセージを数える窓の長さ */
export const MESSAGE_WINDOW_MS = 10_000;

/** 1つの窓で受け付けるメッセージの数。形の正しいメッセージも数え、これを超えたら閉じる */
// 窓は接続ごとに区切るだけなので、境目をまたげば、短い間に60通近く通ることがある。それでも、1本の接続で送り続けて使えるのは
// DO の要求の1日の枠の約13%まで。正しい端末は1問に1〜5通ほどで、人が押す速さなので届かない
export const MAX_MESSAGES_PER_WINDOW = 30;

interface Counts {
  /** 壊れたメッセージの数。接続を開いているあいだ、減らさない */
  invalid: number;
  /** 今の窓が始まった時刻 */
  windowStartedAt: number;
  /** 今の窓で届いたメッセージの数 */
  inWindow: number;
}

export class ViolationCounter {
  readonly #counts = new Map<WebSocket, Counts>();

  /** 数えている接続の本数。閉じた接続が残っていないかを、テストで確かめる */
  get size(): number {
    return this.#counts.size;
  }

  /** 届いたメッセージを、読む前に1通数える。今の窓で上限を超えたら true */
  countMessage(ws: WebSocket, now: number): boolean {
    const counts = this.#countsOf(ws, now);
    if (now - counts.windowStartedAt >= MESSAGE_WINDOW_MS) {
      counts.windowStartedAt = now;
      counts.inWindow = 0;
    }
    counts.inWindow += 1;
    return counts.inWindow > MAX_MESSAGES_PER_WINDOW;
  }

  /** 壊れたメッセージを1回数える。上限の回数に達したら true */
  countInvalid(ws: WebSocket, now: number): boolean {
    const counts = this.#countsOf(ws, now);
    counts.invalid += 1;
    return counts.invalid >= MAX_INVALID_MESSAGES;
  }

  /** 接続を閉じて、数を消す。閉じたあとに届いたメッセージは、webSocketClose がまた消す */
  close(ws: WebSocket): void {
    ws.close(CLOSE_CODES.message_violation, 'message_violation');
    this.forget(ws);
  }

  /** 閉じた接続の数を消す。webSocketClose と webSocketError から呼ぶ。消さないと、DO が休止するまでメモリに残る */
  forget(ws: WebSocket): void {
    this.#counts.delete(ws);
  }

  #countsOf(ws: WebSocket, now: number): Counts {
    let counts = this.#counts.get(ws);
    if (!counts) {
      counts = { invalid: 0, windowStartedAt: now, inWindow: 0 };
      this.#counts.set(ws, counts);
    }
    return counts;
  }
}
