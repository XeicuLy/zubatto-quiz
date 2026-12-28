import { type RefObject, useLayoutEffect, useRef } from 'react';

/** 押した要素が消えるか押せなくなって、フォーカスが body へ落ちているか */
function focusDropped(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/**
 * 画面や帯ごと入れ替わったときに、消えた要素にあったフォーカスを、新しく出た要素で拾う。拾ったかを ref で返す。
 * 拾う要素には tabIndex={-1}（Tab の順番に入れない）と focus-target（スクリプトで移したときに枠を出さない）を付ける
 */
// 押したボタンが消えると、フォーカスは body へ落ち、スクリーンリーダーでは居場所が分からなくなる。
// body に落ちているときだけ移し、ほかの所にあるフォーカスは奪わない。
// 行き先が決まっている操作では使わない（進行の画面は settleFocus で見出しへ移す）。
// 拾ったかは描画に使わないので、state ではなく ref で返す
export function usePickUpDroppedFocus(target: RefObject<HTMLElement | null>): RefObject<boolean> {
  const picked = useRef(false);
  useLayoutEffect(() => {
    if (focusDropped() && target.current !== null) {
      target.current.focus();
      picked.current = true;
    }
  }, [target]);
  return picked;
}

/** ページを移り終えたときに、落ちたフォーカスを、移った先の画面の h1 で拾う。各画面の h1 には tabIndex={-1} と focus-target を付ける */
// 押したリンクやボタンは前の画面ごと消えるので、フォーカスは body へ落ちる。
// 移った先の画面が自分で移したフォーカスや、残った上の帯のリンクにあるフォーカスは奪わない
export function pickUpDroppedFocusAfterNavigation() {
  if (focusDropped()) {
    document.querySelector<HTMLElement>('main h1')?.focus();
  }
}
