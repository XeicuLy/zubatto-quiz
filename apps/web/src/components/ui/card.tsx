import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/tailwind';

/** ひとまとまりの知らせや内容を囲む面。中身の見出しと role（誤りの知らせなら role="alert"）は、画面が書く */
// shadcn/ui の Card をもとにし、本体だけを写した。CardHeader などがないのは、中身の見出しの要素も大きさも画面ごとに違うため
const cardVariants = cva('rounded-panel border-2 bg-card p-5 text-card-foreground', {
  variants: {
    variant: {
      /** ふつうの内容 */
      default: 'border-border',
      /** 誤りの知らせ（読めなかった、ログインが切れた、拒否された） */
      destructive: 'border-destructive',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

type CardProps = ComponentProps<'div'> & VariantProps<typeof cardVariants>;

function Card({ className, variant = 'default', ...props }: CardProps) {
  return <div data-slot="card" className={cn(cardVariants({ variant, className }))} {...props} />;
}

export { Card, cardVariants };
