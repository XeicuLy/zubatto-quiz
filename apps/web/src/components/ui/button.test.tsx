import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Button, buttonVariants } from './button';

describe('Button', () => {
  it('名前の付いたボタンとして出て、押すと onClick を呼ぶ', () => {
    const onClick = vi.fn<() => void>();
    render(<Button onClick={onClick}>部屋を作る</Button>);

    fireEvent.click(screen.getByRole('button', { name: '部屋を作る' }));

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('既定では type="button" で、フォームの中に置いても送らない。submit を渡せば送る', () => {
    const onSubmit = vi.fn<() => void>();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Button>やめる</Button>
        <Button type="submit">参加する</Button>
      </form>,
    );

    expect(screen.getByRole('button', { name: 'やめる' })).toHaveAttribute('type', 'button');
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '参加する' }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('無効のときは押せず、onClick を呼ばない', () => {
    const onClick = vi.fn<() => void>();
    render(
      <Button disabled onClick={onClick}>
        本当に消す
      </Button>,
    );

    const button = screen.getByRole('button', { name: '本当に消す' });
    fireEvent.click(button);

    expect(button).toBeDisabled();
    expect(onClick).not.toHaveBeenCalled();
  });

  // disabled 属性にすると、フォーカスのあるボタンからフォーカスが body へ落ちる（#331）
  describe('処理中（pending）', () => {
    it('押したボタンにフォーカスを残したまま、押せないことを aria-disabled で伝える', () => {
      const { rerender } = render(<Button>保存する</Button>);
      const button = screen.getByRole('button', { name: '保存する' });
      button.focus();

      rerender(<Button pending>保存する</Button>);

      expect(button).toHaveFocus();
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).not.toBeDisabled();
    });

    // ブラウザは、ボタンの上の Enter と Space をクリックに変える。jsdom はキーからクリックを作らないので、クリックで確かめる。
    // 本物のキーは Playwright で確かめた（PR #405）
    it('押しても（Enter や Space が変わるクリックも）、既定の動きを取り消し、onClick を呼ばない', () => {
      const onClick = vi.fn<() => void>();
      render(
        <Button pending onClick={onClick}>
          部屋を作る
        </Button>,
      );

      // fireEvent は、既定の動きが取り消されると false を返す（dispatchEvent の戻り値）
      expect(fireEvent.click(screen.getByRole('button', { name: '部屋を作る' }))).toBe(false);

      expect(onClick).not.toHaveBeenCalled();
    });

    // フォームの中の入力欄で Enter を押すと、ブラウザは送るボタンを押したことにする（暗黙の送信）。そのクリックも止まる
    it('type="submit" でも、フォームを送らない', () => {
      const onSubmit = vi.fn<() => void>();
      render(
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <Button type="submit" pending>
            ホストに追加する
          </Button>
        </form>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'ホストに追加する' }));

      expect(onSubmit).not.toHaveBeenCalled();
    });
  });

  // フォーカスリングは styles.css の :focus-visible が全体に出す（#125）。部品が上書きすると、面ごとの二重の枠が崩れる
  it.each(['default', 'outline', 'destructive', 'link'] as const)(
    'variant が %s でも、フォーカスの見た目を自分で決めない',
    (variant) => {
      for (const size of ['sm', 'default', 'lg', 'stage'] as const) {
        expect(buttonVariants({ variant, size })).not.toMatch(/focus-visible:|outline-none|ring-/);
      }
    },
  );
});
