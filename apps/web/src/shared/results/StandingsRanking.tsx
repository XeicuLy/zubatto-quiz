import type { RankChange, Standings } from '@zubatto-quiz/protocol';
import { cva } from 'class-variance-authority';
import type { Ref } from 'react';

import { formatPoints } from './format';
import { MeChip, numeralVariants } from './RankRow';
import type { Variant } from './variant';

// Tailwind はクラス名を文字列のまま探すので、大きさごとのクラスは組み立てずに書いておく。
// oxfmt は cva の引数の class を並べ替える（.oxfmtrc.json の sortTailwindcss.functions）。定数の表に入れると並べ替えないので、cva で書く

const rootVariants = cva('flex flex-col', {
  variants: {
    variant: {
      projector: 'gap-stage p-stage',
      mobile: 'mt-6 gap-3',
    },
  },
});

const titleVariants = cva('font-bold focus-target', {
  variants: {
    variant: {
      projector: 'text-stage-title',
      mobile: 'text-heading',
    },
  },
});

const subVariants = cva('text-muted-foreground', {
  variants: {
    variant: {
      projector: 'text-stage-label',
      mobile: 'text-note',
    },
  },
});

/**
 * 名前は1行で省略し（name-clip）、行の高さをそろえる。
 * 投影では、人数が少なくても後ろの席から読めるよう、行を見出しと同じ大きさにする。10行でも 1440×900 の1画面に収まる。
 * 列の幅（col の em）はこの大きさで決まるので、表全体に付け、列の名前（thead）だけを小さく戻す
 */
const tableVariants = cva('w-full table-fixed border-separate border-spacing-y-1', {
  variants: {
    variant: {
      projector: 'text-stage-title',
      mobile: 'text-note',
    },
  },
});

const headVariants = cva('whitespace-nowrap text-muted-foreground', {
  variants: {
    variant: {
      projector: 'text-stage-label',
      mobile: '',
    },
  },
});

/**
 * 順位の数字の右に置く、前の問題の締切からの順位の変化（#433）。
 * 投影では、▲・―・▼ を行の 0.7em に、NEW をさらに小さい text-stage-label にする。回答者画面は行と同じ大きさ（14px より小さい段は作らない）。
 * ▲ は正解の色、―・▼・NEW は補足の色にし、▼ を ▲ より控えめにする。自分の行（bg-primary）では色を付けず、形で見分ける
 */
const rankChangeVariants = cva('ml-[0.25em]', {
  variants: {
    variant: { projector: '', mobile: '' },
    kind: { up: '', same: '', down: '', new: '' },
    isMe: { true: '', false: '' },
  },
  compoundVariants: [
    { variant: 'projector', kind: ['up', 'same', 'down'], class: 'text-[0.7em]' },
    { variant: 'projector', kind: 'new', class: 'text-stage-label' },
    { isMe: false, kind: 'up', class: 'text-correct' },
    { isMe: false, kind: ['same', 'down', 'new'], class: 'text-muted-foreground' },
  ],
});

interface RankChangeMarkProps {
  change: RankChange;
  variant: Variant;
  isMe: boolean;
}

/** 記号は aria-hidden にし、sr-only の文で読む（MyPosition の ▲ と同じ形）。どの印にするかはサーバーが決めた kind だけで分け、順位は比べない */
function RankChangeMark({ change, variant, isMe }: RankChangeMarkProps) {
  const className = rankChangeVariants({ variant, kind: change.kind, isMe });
  switch (change.kind) {
    case 'up':
      return (
        <span className={className}>
          <span aria-hidden="true">▲</span>
          <span className={numeralVariants({ variant })}>{change.by}</span>
          <span className="sr-only">つ順位が上がりました</span>
        </span>
      );
    case 'same':
      return (
        <span className={className}>
          <span aria-hidden="true">―</span>
          <span className="sr-only">順位は変わりません</span>
        </span>
      );
    case 'down':
      return (
        <span className={className}>
          <span aria-hidden="true">▼</span>
          <span className="sr-only">順位が下がりました</span>
        </span>
      );
    case 'new':
      return (
        <span className={className}>
          <span aria-hidden="true">NEW</span>
          <span className="sr-only">今回から参加</span>
        </span>
      );
  }
}

export interface StandingsRankingProps {
  standings: Standings;
  variant: Variant;
  /** 回答者画面の自分。上位に入っていれば強調する */
  meId?: string;
  /** 進行画面がホストの操作のあとにフォーカスを移す見出し。渡したときだけ tabIndex={-1} にする */
  headingRef?: Ref<HTMLHeadingElement>;
}

/**
 * ③ 途中経過（F15）。上位10人を、この問題の点と合計で出し、順位の数字の右に前の問題の締切からの順位の変化を添える。
 * 順位はサーバーが付けたまま出す。同点は同じ順位（1位・2位・2位・4位）で、同じ順位の人は入室した順に並んで届く（要件定義書の「同点のとき」）。
 * 回答者画面では meId を渡し、自分の行だけを強調する。進行画面では渡さない
 */
export function StandingsRanking({ standings, variant, meId, headingRef }: StandingsRankingProps) {
  const numeral = numeralVariants({ variant });
  return (
    <section aria-label="途中経過" className={rootVariants({ variant })}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={titleVariants({ variant })}>
          途中経過（第{standings.questionIndex + 1}問まで）
        </h2>
        <p className={subVariants({ variant })}>
          上位{standings.entries.length}人 / {standings.participantCount}人
        </p>
      </header>
      <table aria-label="途中経過" className={tableVariants({ variant })}>
        <colgroup>
          {/* 順位と順位の変化。一番広い「10位 NEW」が、回答者画面の 14px でも入る幅（#433） */}
          <col className="w-[6.5em]" />
          <col />
          <col className="w-[5em]" />
          <col className="w-[5em]" />
        </colgroup>
        <thead className={headVariants({ variant })}>
          <tr>
            <th scope="col" className="px-2 text-left font-normal">
              順位
            </th>
            <th scope="col" className="px-2 text-left font-normal">
              名前
            </th>
            <th scope="col" className="px-2 text-right font-normal">
              この問題
            </th>
            <th scope="col" className="px-2 text-right font-normal">
              合計
            </th>
          </tr>
        </thead>
        <tbody>
          {standings.entries.map((entry) => {
            const isMe = entry.participantId === meId;
            return (
              <tr key={entry.participantId} className={isMe ? 'bg-primary text-primary-foreground' : 'bg-card'}>
                <td className="rounded-l-chip px-2 py-1.5 font-bold whitespace-nowrap tabular-nums">
                  <span className={numeral}>{entry.rank}</span>位
                  {entry.rankChange !== null && (
                    <RankChangeMark change={entry.rankChange} variant={variant} isMe={isMe} />
                  )}
                </td>
                <td className="px-2 py-1.5">
                  <p className="flex items-baseline gap-2">
                    <span className="name-clip font-bold" title={entry.name}>
                      {entry.name}
                    </span>
                    {isMe && <MeChip />}
                  </p>
                </td>
                <td
                  className={`px-2 py-1.5 text-right tabular-nums ${entry.points === 0 && !isMe ? 'text-muted-foreground' : ''}`}
                >
                  +{formatPoints(entry.points)}
                </td>
                <td className={`rounded-r-chip px-2 py-1.5 text-right tabular-nums ${numeral}`}>
                  {formatPoints(entry.totalScore)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
