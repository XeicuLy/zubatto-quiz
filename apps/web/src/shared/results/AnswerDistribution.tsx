import type { Revealed } from '@zubatto-quiz/protocol';

import { choiceColors } from './choice-colors';
import { ChoiceNumber } from './choice-style';

export interface AnswerDistributionProps {
  revealed: Revealed;
  /** 受付開始で届いた選択肢。届いていなければ番号だけを出す */
  choices: string[] | null;
}

/**
 * ① 回答の分布（F13）。正解だけ色を残し、ほかは沈める。人数は棒の長さと数字の両方で出す。
 * 投影する進行画面でだけ使うので、文字は vw で伸びるトークン（text-choice）で書く。
 * 人数は部屋の DO が締切のあとに数えたものなので、ここでは数え直さない。
 * 選択肢のコメント（F20）は、行の中で選択肢の文の下に出し、行と一緒に読まれるようにする。
 * revealed はホストにだけ届くので、回答者の画面には出ない
 */
export function AnswerDistribution({ revealed, choices }: AnswerDistributionProps) {
  return (
    <ol aria-label="回答の分布" className="grid flex-1 grid-cols-1 content-start gap-3 text-choice font-bold">
      {revealed.choiceCounts.map((count, index) => {
        const isCorrect = index === revealed.correctIndex;
        const colors = choiceColors[index];
        // コメントは任意で、空文字は「ない」。protocol は空の配列も許すので、届かない番号も空として扱う
        const comment = revealed.choiceComments[index] ?? '';
        return (
          <li
            // 選択肢の並びは締切のあとに変わらないので、番号を key にしてよい
            key={index}
            className={`relative min-w-0 overflow-hidden rounded-panel ${
              isCorrect
                ? `${colors.panel} ring-4 ring-foreground ring-offset-4 ring-offset-background`
                : 'bg-muted text-muted-foreground'
            }`}
          >
            {/* 幅は人数で変わるので、クラスではなく style で渡す。React は CSSOM で書くので、CSP の style-src に触れない */}
            <div
              className={`absolute inset-y-0 left-0 ${isCorrect ? 'bg-background/20' : colors.bar}`}
              style={{ width: `${barRatioOf(count, revealed.answeredCount) * 100}%` }}
              aria-hidden="true"
            />
            <div className="relative flex items-center gap-[0.6em] px-[0.7em] py-[0.4em]">
              <ChoiceNumber index={index} className={isCorrect ? colors.badge : colors.badgeMuted} />
              <div className="min-w-0 flex-1 wrap-anywhere">
                {choices?.[index] ?? ''}
                {comment !== '' && (
                  // ホストのスマホの幅では行が倍の高さになり、正解と人数が埋もれるので出さない（docs/design/README.md）
                  <p className="hidden text-stage-comment font-normal md:block">{comment}</p>
                )}
              </div>
              {isCorrect && <span className="shrink-0 text-[0.7em]">○ 正解</span>}
              <span className="shrink-0 font-bold tabular-nums">
                <span className="font-numeral">{count}</span>
                <span className="ml-1 text-[0.6em]">人</span>
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * 棒の長さ（0〜1）。回答した人のうち、その選択肢を選んだ人の割合にする。
 * どの選択肢の棒を足しても、ちょうど1本ぶん（100%）になる
 */
function barRatioOf(count: number, answeredCount: number): number {
  // だれも答えていないときに割ると NaN になり、"NaN%" はブラウザに捨てられて棒が消える
  return answeredCount === 0 ? 0 : count / answeredCount;
}
