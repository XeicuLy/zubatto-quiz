import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/tailwind';

/**
 * ボタンの見た目。色は役割で選び、面（明るい・暗い）では選ばない。
 * <Link> をボタンの見た目にするときは、Button の render ではなく、この class を渡す。render だと、リンクとして読まれなくなる
 */
// shadcn/ui の Button をもとにし、次のものを外した。
// - フォーカスの class: styles.css の :focus-visible が、面ごとの二重の枠を全体に出す
// - transition-all: 動きは最速正解者と優勝の発表の1か所だけにする（docs/design/README.md）
// アイコン（svg）は文字の 1.25 倍にする。size-* を付けた svg は、その大きさのまま。
// 処理中（pending）は aria-disabled で表すので、disabled と同じ薄い見た目を、aria-disabled にも付ける
const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-related rounded-full font-bold whitespace-nowrap select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-[1.25em]',
  {
    variants: {
      variant: {
        /** その画面でいちばん押してほしい操作 */
        default: 'bg-primary text-primary-foreground',
        /** 主の操作と並ぶ、別の操作。枠は文字と同じ色にし、どちらの面でも背景に 3:1 以上にする */
        outline: 'border-2 border-foreground',
        /** 消すなど、戻せない操作 */
        destructive: 'bg-destructive text-destructive-foreground',
        /** 目立たせない操作。危ない操作のときは className="text-destructive" で色を変える */
        link: 'text-muted-foreground underline underline-offset-4 disabled:no-underline aria-disabled:no-underline',
      },
      size: {
        /** 一覧の行の中など、いくつも並ぶ場所 */
        sm: 'h-9 px-4 text-note',
        default: 'h-11 px-5 text-label',
        /** 画面に1つの大きな操作（ログイン、ホストの進行） */
        lg: 'h-14 px-6 text-label',
        /**
         * プロジェクターに映す画面（ホストの待機画面など）だけで使う。文字は画面の幅で伸びる text-stage-label にし、
         * 高さと余白は default の比（16px の文字に h-11・px-5）を em で写して、文字と一緒に伸ばす
         */
        stage: 'h-[2.75em] px-[1.25em] text-stage-label',
      },
    },
    compoundVariants: [
      {
        // 早押しパネルの厚み。押すと沈む。目立たせるのは、主の大きいボタンだけにする
        variant: 'default',
        size: 'lg',
        class: 'shadow-panel active:translate-y-1.5 active:shadow-none',
      },
    ],
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

// className は文字列だけを受け取る。Base UI は関数も許すが、cva を通すと捨てられるうえ、画面が土台の API につながってしまう。
// 同じ理由で、focusableWhenDisabled も受け取らず、pending で渡す
type ButtonProps = Omit<ButtonPrimitive.Props, 'className' | 'focusableWhenDisabled'> &
  VariantProps<typeof buttonVariants> & {
    className?: string;
    /**
     * 押した操作を送っているあいだ。押せなくするが、disabled と違って、フォーカスはボタンに残る。
     * 押しても onClick を呼ばず、type="submit" でもフォームを送らないので、二度押ししても送るのは1回だけ
     */
    pending?: boolean;
  };

/** type の既定は "button"（Base UI が付ける）。フォームを送るボタンだけ type="submit" を渡す */
function Button({
  className,
  variant = 'default',
  size = 'default',
  pending = false,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      disabled={disabled === true || pending}
      focusableWhenDisabled={pending}
      {...props}
    />
  );
}

export { Button, buttonVariants };
