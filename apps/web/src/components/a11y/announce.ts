import { type RefObject, useEffect } from 'react';
import { createStore } from 'zustand/vanilla';

/** polite はふつうの知らせ。assertive は読み上げ中の文を止めてでも伝える、急ぎの知らせ（部屋が終わった・別のタブで開いた など） */
export type Politeness = 'polite' | 'assertive';

/** 空にしてから文を入れるまでの間。続けて書き換えると、読み上げソフトが「変わっていない」と見なすことがある */
export const ANNOUNCE_DELAY_MS = 100;

/** 読み上げ領域（Announcer）に出す文。画面は箱を持たず、ここに文だけを渡す */
export const announcements = createStore<Record<Politeness, string>>()(() => ({ polite: '', assertive: '' }));

const timers: Partial<Record<Politeness, ReturnType<typeof setTimeout>>> = {};
/** 空にしたあと、間を空けて入れるのを待っている文 */
const pending: Partial<Record<Politeness, string>> = {};

/**
 * 読み上げ領域に文を渡す。同じ文を続けて渡しても読まれるよう、一度空にしてから入れる。
 * 待っているあいだに次の文が来たら、後の文だけを入れる
 */
export function announce(message: string, politeness: Politeness = 'polite') {
  clearTimeout(timers[politeness]);
  pending[politeness] = message;
  announcements.setState({ [politeness]: '' });
  timers[politeness] = setTimeout(() => {
    pending[politeness] = undefined;
    announcements.setState({ [politeness]: message });
  }, ANNOUNCE_DELAY_MS);
}

/**
 * 渡した文を取り下げる。まだ入れていなければ入れるのをやめ、入っていれば領域を空にする。
 * ほかの部品があとから渡した文は残す。目には見えない領域なので、残すとスクリーンリーダーで下まで読んだときに古い文に当たる
 */
function withdraw(message: string, politeness: Politeness) {
  if (pending[politeness] === message) {
    clearTimeout(timers[politeness]);
    pending[politeness] = undefined;
  }
  if (announcements.getState()[politeness] === message) {
    announcements.setState({ [politeness]: '' });
  }
}

/** 待っている文を捨て、両方の領域を空にする。テストのあとに前の文が残らないよう、test/setup.ts が呼ぶ */
export function clearAnnouncements() {
  clearTimeout(timers.polite);
  clearTimeout(timers.assertive);
  pending.polite = undefined;
  pending.assertive = undefined;
  announcements.setState({ polite: '', assertive: '' });
}

/**
 * 画面の状態から決まる文を、変わるたびに読み上げる。null のあいだは何も言わない。
 * 文が変わるか部品が消えたら、前の文を取り下げる（withdraw）。画面が替わっても、前の画面の文を領域に残さない（#334）。
 * 消える前に入れていなければ、読まれずに終わる。そのときは次の画面がもう見えているので、読まなくてよい。
 * StrictMode で effect が2回走っても、取り下げてから同じ文を待ち直すだけで、読まれるのは1回。
 * readByFocus は usePickUpDroppedFocus の返す ref。文の要素が落ちたフォーカスを拾っていれば、読み上げソフトがその文を読むので、
 * 領域には渡さない。拾うのは layout effect で、この effect より先に走るので、ここで読めば間に合う
 */
export function useAnnouncement(
  message: string | null,
  politeness: Politeness = 'polite',
  readByFocus?: RefObject<boolean>,
) {
  useEffect(() => {
    if (message === null || readByFocus?.current === true) {
      return;
    }
    announce(message, politeness);
    return () => withdraw(message, politeness);
  }, [message, politeness, readByFocus]);
}
