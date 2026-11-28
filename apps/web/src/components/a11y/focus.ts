import { type RefObject, useLayoutEffect } from 'react';

/**
 * 画面や帯ごと入れ替わったときに、消えた要素にあったフォーカスを、新しく出た要素で拾う（#331）。
 * 押したボタンが入れ替わりで消えると、フォーカスは body へ落ち、スクリーンリーダーでは居場所が分からなくなる。
 * 出たときにフォーカスが body に落ちているときだけ移し、ほかの所にあるフォーカスは奪わない。
 * 拾う要素には tabIndex={-1}（Tab の順番に入れない）と focus-target（スクリプトで移したときに枠を出さない）を付ける。
 * 押した操作のあとに、行き先が決まっているときはこれを使わない（進行の画面は settleFocus で見出しへ移す）
 */
export function usePickUpDroppedFocus(target: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) {
      target.current?.focus();
    }
  }, [target]);
}
