import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import type { Variant } from '@/shared/results/variant';

import { MessageScreen } from './MessageScreen';

const variants: Variant[] = ['projector', 'mobile'];

describe.each(variants)('知らせの画面（%s）', (variant) => {
  it('見出しと本文を出す', () => {
    render(
      <MessageScreen
        variant={variant}
        title="部屋が見つかりません"
        body="URL が正しいか、ホストに確かめてください。"
      />,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('部屋が見つかりません');
    expect(screen.getByText('URL が正しいか、ホストに確かめてください。')).toBeInTheDocument();
  });

  it('本文のあとに、渡した操作を置く', () => {
    render(
      <MessageScreen variant={variant} title="部屋が見つかりません" body="一覧から開き直してください。">
        <a href="/admin">一覧へ戻る</a>
      </MessageScreen>,
    );

    expect(screen.getByRole('main').lastElementChild).toBe(screen.getByRole('link', { name: '一覧へ戻る' }));
  });

  // 画面ごと入れ替わると、前の画面にあったフォーカスは消えて body へ落ちる（#331）
  it('出たときにフォーカスが body に落ちていたら、見出しで拾う', () => {
    render(
      <MessageScreen variant={variant} title="この部屋は終わりました" body="一覧から新しく部屋を作ってください。" />,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('ほかの所にあるフォーカスは奪わない', () => {
    render(<WithOtherButton variant={variant} />);
    const other = screen.getByRole('button', { name: '音を消す' });
    other.focus();

    // fireEvent.click はフォーカスを動かさない。押したことだけにして、フォーカスは「音を消す」に置いたままにする
    fireEvent.click(screen.getByRole('button', { name: '閉じたことにする' }));

    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(other).toHaveFocus();
  });

  it('読み上げは呼ぶ側の接続のお知らせに任せ、role="status" を付けない', () => {
    render(<MessageScreen variant={variant} title="接続が閉じました" body="ページを読み込み直してください。" />);

    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('大きさ', () => {
  it('projector は画面の幅で伸びる文字にする', () => {
    render(<MessageScreen variant="projector" title="部屋が見つかりません" body="一覧から開き直してください。" />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('text-stage-title');
    expect(screen.getByText('一覧から開き直してください。')).toHaveClass('text-stage-label');
  });

  it('mobile は md: のクラスを使わず、max-w-md の列に収める', () => {
    const { container } = render(
      <MessageScreen variant="mobile" title="この部屋は満員です" body="ホストに、別の部屋を作れるか聞いてください。" />,
    );

    expect(container.querySelector('[class*="md:"]')).toBeNull();
    expect(screen.getByRole('main')).toHaveClass('max-w-md');
  });
});

/** フォーカスを持ったままのボタンの横に、あとから知らせの画面を出す */
function WithOtherButton({ variant }: { variant: Variant }) {
  const [closed, setClosed] = useState(false);
  return (
    <>
      <button type="button">音を消す</button>
      <button type="button" onClick={() => setClosed(true)}>
        閉じたことにする
      </button>
      {closed && <MessageScreen variant={variant} title="この部屋は終わりました" body="一覧から開き直してください。" />}
    </>
  );
}
