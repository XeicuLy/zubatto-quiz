import { type RefObject, useLayoutEffect } from 'react';

/** 要素の高さを測り、html の CSS 変数 variable に入れる。要素がなくなったら外す */
// 高さは中身と画面の幅で変わるので、決め打ちせずに測る。ResizeObserver は描く前に知らせるので、測る前の値が一瞬見えることはない。
// - --fixed-bar-height: 編集画面の、下に固定した保存の帯。その分だけページの下を空け、欄が帯の下に隠れないようにする
//   （styles.css の scroll-padding-bottom と、画面の下の余白）
// - --header-height: 管理画面の上の帯。toast（components/ui/toast.tsx）をその下に出し、ログアウトやリンクに重ねない
export function useHeightVariable(element: RefObject<HTMLElement | null>, variable: `--${string}`) {
  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) {
      return;
    }
    const root = document.documentElement;
    const observer = new ResizeObserver(([entry]) => {
      // 枠線も帯の一部なので、border-box の高さを使う
      root.style.setProperty(variable, `${entry.borderBoxSize[0].blockSize}px`);
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
      root.style.removeProperty(variable);
    };
  }, [element, variable]);
}
