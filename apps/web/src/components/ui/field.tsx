import { createContext, use, useId, type ComponentProps, type ReactNode } from 'react';

import { cn } from '@/lib/tailwind';

/** Field が入力欄に渡す、ラベル・ヒント・誤りとのつなぎ */
interface FieldControl {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

const FieldControlContext = createContext<FieldControl | null>(null);

interface FieldProps {
  /** 入力欄の名前。ラベルとして出し、読み上げでも入力欄の名前になる */
  label: ReactNode;
  /** 何を入れるかの補足。誤りがあるあいだは、誤りに置き換える */
  hint?: string;
  /** 入れたものの誤り。null か undefined なら誤りなし。文字として描く（入れた名前が含まれることがある） */
  error?: string | null;
  className?: string;
  /** 入力欄（Input か Textarea）。Field の中に置くと、id と aria-* が自動でつながる */
  children: ReactNode;
}

/**
 * ラベル・入力欄・ヒント・誤りをまとめる。id と aria-* は自動でつながるので、画面は書かない。
 * 誤りがあるあいだは、ヒントのかわりに誤りを role="alert" で出す
 */
// shadcn/ui の field は、部品を並べるだけで id をつながないので使わない。
// Base UI の Field も、検証の仕組みを持ち込むので使わない。ここでは protocol のスキーマで確かめた誤りの文字を渡すだけ
function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const invalid = error !== null && error !== undefined;
  const describedBy = invalid ? errorId : hint === undefined ? undefined : hintId;

  return (
    <div data-slot="field" className={cn('flex flex-col gap-related', className)}>
      <label htmlFor={id} className="text-label font-bold">
        {label}
      </label>
      <FieldControlContext value={{ id, 'aria-invalid': invalid, 'aria-describedby': describedBy }}>
        {children}
      </FieldControlContext>
      {invalid ? (
        <p id={errorId} role="alert" className="font-bold text-destructive">
          {error}
        </p>
      ) : (
        hint !== undefined && (
          <p id={hintId} className="text-note text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/** 1行の入力欄。Field の中に置くと、ラベルや誤りとつながる。外では、ふつうの input として動く（aria-label で名付ける欄） */
// フォーカスの class は書かない。styles.css の :focus-visible が、面ごとの二重の枠を全体に出す。
// 枠は border-input ではなく muted-foreground にし、どちらの面でも背景に 3:1 以上にする。
// placeholder の文字も、入れる値の例を読ませるので、欄の背景に 4.5:1 以上にする（test/contrast.test.ts）。
// Base UI の Input は使わない。Base UI の Field とつなぐための部品で、つながなければ、ただの <input> と同じ
function Input({ className, ...props }: ComponentProps<'input'>) {
  const control = use(FieldControlContext);
  return (
    <input
      data-slot="input"
      className={cn(
        'w-full min-w-0 rounded-chip border-2 border-muted-foreground bg-card px-4 py-3 text-body text-card-foreground placeholder:text-muted-foreground aria-invalid:border-destructive',
        className,
      )}
      {...props}
      // つなぎは props のあとに置き、画面から id を渡してもラベルとのつなぎが崩れないようにする
      {...control}
    />
  );
}

/** 複数行の入力欄。打った行の分だけ高くなる（効かないブラウザでは rows の高さ） */
// 枠と色は Input とそろえる。class を定数にまとめないのは、oxfmt が並べ替えるのが className と cn・cva の引数の文字だけのため
function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  const control = use(FieldControlContext);
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'field-sizing-content min-h-16 w-full rounded-chip border-2 border-muted-foreground bg-card px-4 py-3 text-body text-card-foreground placeholder:text-muted-foreground aria-invalid:border-destructive',
        className,
      )}
      {...props}
      {...control}
    />
  );
}

export { Field, Input, Textarea };
