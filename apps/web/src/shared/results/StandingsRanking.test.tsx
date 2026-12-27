import { render, screen, within } from '@testing-library/react';
import type { Standings } from '@zubatto-quiz/protocol';
import { describe, expect, it } from 'vitest';

import { StandingsRanking } from './StandingsRanking';
import type { Variant } from './variant';

const id = (n: number) => `6f1c1c2e-2b8a-4c55-9d5e-1a2b3c4d5e${String(n).padStart(2, '0')}`;
const LONG_NAME = 'ながいながいなまえのさんじゅうもじくらいあるひとです';
const variants: Variant[] = ['projector', 'mobile'];

/** 同点を含む途中経過。同じ順位の人は、サーバーが入室した順に並べて送る */
const standings: Standings = {
  type: 'standings',
  questionId: 'q-3',
  questionIndex: 2,
  participantCount: 18,
  entries: [
    { participantId: id(1), name: '🎍たろう🎍', rank: 1, totalScore: 2980, points: 1000, rankChange: null },
    { participantId: id(2), name: 'はなこ', rank: 2, totalScore: 2845, points: 912, rankChange: null },
    { participantId: id(3), name: LONG_NAME, rank: 2, totalScore: 2845, points: 843, rankChange: null },
    { participantId: id(4), name: '部長', rank: 4, totalScore: 2205, points: 0, rankChange: null },
  ],
};

function rowTexts(element: HTMLElement, role: 'row' | 'listitem') {
  return within(element)
    .getAllByRole(role)
    .map((row) => row.textContent);
}

describe.each(variants)('③ 途中経過（F15・%s）', (variant) => {
  it('上位の人を順位・名前・この問題の点・合計で出し、同点は同じ順位にする', () => {
    render(<StandingsRanking standings={standings} variant={variant} />);

    const table = screen.getByRole('table', { name: '途中経過' });
    expect(rowTexts(table, 'row').slice(1)).toEqual([
      '1位🎍たろう🎍+1,0002,980',
      '2位はなこ+9122,845',
      `2位${LONG_NAME}+8432,845`,
      '4位部長+02,205',
    ]);
  });

  it('何問目までの途中経過か、何人中の上位かを出す', () => {
    const { container } = render(<StandingsRanking standings={standings} variant={variant} />);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('途中経過（第3問まで）');
    expect(container).toHaveTextContent('上位4人 / 18人');
  });

  it('長い名前は1行で省略し、title で全文を見せる', () => {
    render(<StandingsRanking standings={standings} variant={variant} />);

    expect(screen.getByTitle(LONG_NAME)).toHaveClass('name-clip');
  });
});

describe('③ 途中経過の、自分の行の強調', () => {
  it('回答者画面では、自分が上位に入っていれば、その行だけを強調する', () => {
    render(<StandingsRanking standings={standings} variant="mobile" meId={id(3)} />);

    const rows = within(screen.getByRole('table', { name: '途中経過' })).getAllByRole('row');
    const mine = rows.filter((row) => within(row).queryByText('あなた') !== null);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toHaveTextContent(LONG_NAME);
  });

  it('自分が上位に入っていなければ、どの行も強調しない', () => {
    render(<StandingsRanking standings={standings} variant="mobile" meId={id(9)} />);

    expect(screen.queryByText('あなた')).toBeNull();
  });

  it('進行画面では自分を渡さないので、強調しない', () => {
    render(<StandingsRanking standings={standings} variant="projector" />);

    expect(screen.queryByText('あなた')).toBeNull();
  });
});

/** 前の問題の締切からの順位の変化を、4種類と null で1行ずつ持つ途中経過 */
const changed: Standings = {
  ...standings,
  entries: [
    {
      participantId: id(1),
      name: 'たろう',
      rank: 1,
      totalScore: 2980,
      points: 1000,
      rankChange: { kind: 'up', by: 3 },
    },
    { participantId: id(2), name: 'はなこ', rank: 2, totalScore: 2845, points: 912, rankChange: { kind: 'same' } },
    { participantId: id(3), name: 'じろう', rank: 3, totalScore: 2410, points: 0, rankChange: { kind: 'down' } },
    { participantId: id(4), name: 'さぶろう', rank: 4, totalScore: 1200, points: 1200, rankChange: { kind: 'new' } },
    { participantId: id(5), name: 'しろう', rank: 5, totalScore: 980, points: 0, rankChange: null },
  ],
};

/** 順位のセル（各行の最初のセル）。見出しの行は除く */
function rankCells() {
  return within(screen.getByRole('table', { name: '途中経過' }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]);
}

/** 目に見える文字。sr-only の読み上げの文を除く */
function visibleText(element: Element) {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('.sr-only').forEach((node) => node.remove());
  return copy.textContent;
}

/** 読み上げられる文字。aria-hidden の記号を除く */
function spokenText(element: Element) {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((node) => node.remove());
  return copy.textContent;
}

describe.each(variants)('③ 途中経過の順位の変化（F15・%s）', (variant) => {
  it('順位の数字の右に、▲幅・―・▼・NEW を出し、null の行には何も出さない', () => {
    render(<StandingsRanking standings={changed} variant={variant} />);

    expect(rankCells().map(visibleText)).toEqual(['1位▲3', '2位―', '3位▼', '4位NEW', '5位']);
  });

  it('記号は読み上げず、順位の変化を文で読む', () => {
    render(<StandingsRanking standings={changed} variant={variant} />);

    expect(rankCells().map(spokenText)).toEqual([
      '1位3つ順位が上がりました',
      '2位順位は変わりません',
      '3位順位が下がりました',
      '4位今回から参加',
      '5位',
    ]);
  });

  it('自分の行では色を付けず、行の文字の色のまま形で見分ける', () => {
    for (const me of [1, 2, 3, 4]) {
      const { unmount } = render(<StandingsRanking standings={changed} variant={variant} meId={id(me)} />);

      const mark = rankCells()[me - 1].lastElementChild;
      expect(mark).not.toHaveClass('text-correct');
      expect(mark).not.toHaveClass('text-muted-foreground');
      unmount();
    }
  });
});
