import { cva } from 'class-variance-authority';
import { useRef } from 'react';

import { useAnnouncement } from '@/components/a11y/announce';
import { usePickUpDroppedFocus } from '@/components/a11y/focus';
import type { Variant } from '@/shared/results/variant';

// oxfmt は cva の引数の class を並べ替える（.oxfmtrc.json の sortTailwindcss.functions）。定数の表に入れると並べ替えないので、cva で書く

/**
 * 投影では、外の flex の列（HostPage の min-h-dvh の箱）の残りを埋める。下に操作の帯が並ぶので、min-h-dvh にはしない。
 * 回答者画面は1枚の画面なので、自分で min-h-dvh にする。右下の効果音の切り替えに重ならないよう pb-24 を空ける
 */
const mainVariants = cva('flex flex-col justify-center', {
  variants: {
    variant: {
      projector: 'flex-1 p-stage',
      mobile: 'mx-auto min-h-dvh max-w-md px-5 pb-24',
    },
  },
});

const textVariants = cva('font-bold focus-target', {
  variants: {
    variant: {
      projector: 'text-stage-title',
      mobile: 'text-heading',
    },
  },
});

/**
 * 部屋の様子や結果が届くまでのつなぎの画面。進行画面（投影）と回答者画面で使う。
 * 画面ごと現れるので role="status" は付けず、読み上げ領域に文を渡す
 */
export function StatusScreen({ variant, children }: { variant: Variant; children: string }) {
  return (
    <main className={mainVariants({ variant })}>
      {/* 文が替わったら作り直す。文がフォーカスを持っていれば、作り直しで落ちたフォーカスを新しい文が拾う */}
      <StatusText key={children} variant={variant}>
        {children}
      </StatusText>
    </main>
  );
}

/**
 * つなぎの文。押したボタンと一緒に前の画面が消えたとき（回答者の「参加する」、一覧の「部屋を作る」）は、落ちたフォーカスを拾う（#334）。
 * 拾った文は読み上げソフトが読むので、領域には渡さない。渡すと2回読まれる。フォーカスがほかの所にあれば、領域に渡す
 */
function StatusText({ variant, children }: { variant: Variant; children: string }) {
  const text = useRef<HTMLParagraphElement>(null);
  const picked = usePickUpDroppedFocus(text);
  useAnnouncement(children, 'polite', picked);
  return (
    <p ref={text} tabIndex={-1} className={textVariants({ variant })}>
      {children}
    </p>
  );
}
