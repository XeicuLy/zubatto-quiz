import { type RefObject, useEffect } from 'react';
import { createStore } from 'zustand/vanilla';

/** polite はふつうの知らせ。assertive は読み上げ中の文を止めてでも伝える、急ぎの知らせ（部屋が終わった・別のタブで開いた など） */
export type Politeness = 'polite' | 'assertive';

/** 空にしてから文を入れるまでの間。続けて書き換えると、読み上げソフトが「変わっていない」と見なすことがある */
export const ANNOUNCE_DELAY_MS = 100;

/** 読み上げ領域（Announcer）に出す文。画面は箱を持たず、ここに文だけを渡す */
export const announcements = createStore<Record<Politeness, string>>()(() => ({ polite: '', assertive: '' }));

const timers: Partial<Record<Politeness, ReturnType<typeof setTimeout>>> = {};
/** 領域ごとに、いま待っているか入っている文の番号。announce のたびに振る */
// 取り下げる文を文面で見分けると、2つの部品が同じ文を渡したときに、先の部品があとの部品の文まで消してしまう
const latest: Partial<Record<Politeness, number>> = {};
let lastId = 0;

/** 読み上げ領域に文を渡す。取り下げるときに使う番号を返す */
// 同じ文を続けて渡しても読まれるよう、一度空にしてから入れる。待っているあいだに次の文が来たら、後の文だけを入れる
export function announce(message: string, politeness: Politeness = 'polite'): number {
  lastId += 1;
  latest[politeness] = lastId;
  clearTimeout(timers[politeness]);
  announcements.setState({ [politeness]: '' });
  timers[politeness] = setTimeout(() => {
    announcements.setState({ [politeness]: message });
  }, ANNOUNCE_DELAY_MS);
  return lastId;
}

/** announce が返した番号の文を取り下げる。あとから別の文が渡されていれば（同じ文面でも）、そちらは残す */
// 目には見えない領域なので、残すと、スクリーンリーダーで下まで読んだときに古い文に当たる。
// 経路を移ったときに領域をまとめて空にする形にはしない。移った先の画面が渡した文まで消えるため
function withdraw(id: number, politeness: Politeness) {
  if (latest[politeness] !== id) {
    return;
  }
  latest[politeness] = undefined;
  clearTimeout(timers[politeness]);
  announcements.setState({ [politeness]: '' });
}

/** 待っている文を捨て、両方の領域を空にする。テストのあとに前の文が残らないよう、test/setup.ts が呼ぶ */
export function clearAnnouncements() {
  clearTimeout(timers.polite);
  clearTimeout(timers.assertive);
  latest.polite = undefined;
  latest.assertive = undefined;
  announcements.setState({ polite: '', assertive: '' });
}

/**
 * 画面の状態から決まる文を、変わるたびに読み上げる。null のあいだは何も言わず、文が変わるか部品が消えたら前の文を取り下げる。
 * readByFocus には usePickUpDroppedFocus の返す ref を渡す。フォーカスを拾った要素の文は読み上げソフトが読むので、2回読ませない
 */
// 消える前に入れていなければ、読まれずに終わる。そのときは次の画面がもう見えているので、読まなくてよい。
// フォーカスを拾うのは layout effect で、この effect より先に走るので、ここで readByFocus を読めば間に合う
export function useAnnouncement(
  message: string | null,
  politeness: Politeness = 'polite',
  readByFocus?: RefObject<boolean>,
) {
  useEffect(() => {
    if (message === null || readByFocus?.current === true) {
      return;
    }
    const id = announce(message, politeness);
    return () => withdraw(id, politeness);
  }, [message, politeness, readByFocus]);
}
