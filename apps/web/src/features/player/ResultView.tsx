import type { MyResult, RoomPhase } from '@zubatto-quiz/protocol';

import type { CurrentQuestion } from '@/realtime/room-store';
import { FastestCorrect } from '@/shared/results/FastestCorrect';
import { MyPosition } from '@/shared/results/MyPosition';
import { QuestionResult } from '@/shared/results/QuestionResult';
import { StandingsRanking } from '@/shared/results/StandingsRanking';

export interface ResultViewProps {
  question: CurrentQuestion;
  myResult: MyResult;
  /** 部屋の段階。revealed・fastest・standings のどれか */
  phase: RoomPhase;
  questionCount: number;
  meId: string;
}

/** 回答者の締切のあとの画面。自分の正誤と得点、最速正解、途中経過を、段階に合わせて出す */
export function ResultView({ question, myResult, phase, questionCount, meId }: ResultViewProps) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-4 pb-24">
      <header className="flex items-center justify-between gap-4 border-b border-border pb-3">
        <p className="shrink-0 text-heading font-bold">
          第{question.questionIndex + 1}問 <span className="text-note text-muted-foreground">/ {questionCount}</span>
        </p>
        <p className="shrink-0 text-muted-foreground">締め切りました</p>
      </header>
      {phase === 'standings' && question.standings !== null ? (
        <StandingsRanking standings={question.standings} variant="mobile" meId={meId} />
      ) : (
        <>
          <QuestionResult result={myResult} choices={question.choices} />
          <MyPosition
            position={myResult.position}
            totalScore={myResult.totalScore}
            remainingMaxPoints={myResult.remainingMaxPoints}
            remainingQuestions={questionCount - question.questionIndex - 1}
          />
          {question.fastest !== null && (
            <FastestCorrect
              fastest={question.fastest}
              questionIndex={question.questionIndex}
              choices={question.choices}
              variant="mobile"
            />
          )}
        </>
      )}
    </main>
  );
}
