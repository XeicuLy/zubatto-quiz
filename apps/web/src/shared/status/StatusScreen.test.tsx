import { render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ANNOUNCE_DELAY_MS } from '@/components/a11y/announce';
import { Announcer } from '@/components/a11y/Announcer';
import type { Variant } from '@/shared/results/variant';

import { liveRegion } from '../../../test/live-region';
import { StatusScreen } from './StatusScreen';

const variants: Variant[] = ['projector', 'mobile'];

describe.each(variants)('つなぎの画面（%s）', (variant) => {
  it('フォーカスがほかの所にあれば、文を出して読み上げ領域に渡し、フォーカスは奪わない', async () => {
    render(<Announcer />);
    render(<button type="button">進行の帯のボタン</button>);
    screen.getByRole('button').focus();

    render(<StatusScreen variant={variant}>部屋に入っています…</StatusScreen>);

    expect(screen.getByRole('main')).toHaveTextContent('部屋に入っています…');
    await waitFor(() => expect(liveRegion('polite')).toHaveTextContent('部屋に入っています…'));
    expect(screen.getByRole('button')).toHaveFocus();
  });

  it('押したボタンと一緒に前の画面が消えてフォーカスが落ちていれば、文で拾い、同じ文は読み上げ領域に渡さない（#334）', async () => {
    render(<Announcer />);

    const { rerender } = render(<StatusScreen variant={variant}>部屋に入っています…</StatusScreen>);

    // 読み上げソフトはフォーカスした文を読む。領域にも渡すと2回読まれる
    const text = within(screen.getByRole('main')).getByText('部屋に入っています…');
    expect(text).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, ANNOUNCE_DELAY_MS * 2));
    expect(liveRegion('polite')).toBeEmptyDOMElement();

    // 文が替わったら、新しい文がフォーカスを引き継ぐ。フォーカスのある要素の書き換えは読まれないため
    rerender(<StatusScreen variant={variant}>最終の結果を発表しています</StatusScreen>);
    expect(within(screen.getByRole('main')).getByText('最終の結果を発表しています')).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, ANNOUNCE_DELAY_MS * 2));
    expect(liveRegion('polite')).toBeEmptyDOMElement();
  });

  it('フォーカスがほかの所にあるまま文が替わったら、新しい文を読み上げ領域に渡す', async () => {
    render(<Announcer />);
    render(<button type="button">進行の帯のボタン</button>);
    screen.getByRole('button').focus();
    const { rerender } = render(<StatusScreen variant={variant}>部屋の様子を読み込んでいます</StatusScreen>);

    rerender(<StatusScreen variant={variant}>結果を集計しています</StatusScreen>);

    await waitFor(() => expect(liveRegion('polite')).toHaveTextContent(/^結果を集計しています$/));
    expect(screen.getByRole('button')).toHaveFocus();
  });

  it('画面ごと現れるので、role="status" を付けない', () => {
    render(<StatusScreen variant={variant}>結果を集計しています</StatusScreen>);

    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('大きさ', () => {
  it('projector は画面の幅で伸びる文字にする', () => {
    render(<StatusScreen variant="projector">結果を集計しています</StatusScreen>);

    expect(screen.getByText('結果を集計しています')).toHaveClass('text-stage-title');
  });

  it('mobile は md: のクラスを使わず、max-w-md の列に収める', () => {
    const { container } = render(<StatusScreen variant="mobile">部屋に入っています…</StatusScreen>);

    expect(container.querySelector('[class*="md:"]')).toBeNull();
    expect(screen.getByRole('main')).toHaveClass('max-w-md');
  });
});
