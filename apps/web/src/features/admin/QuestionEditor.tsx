import { MAX_CHOICES, MAX_LIMIT_MS, MIN_CHOICES, MIN_LIMIT_MS } from '@zubatto-quiz/protocol';
import { useId, useImperativeHandle, useRef, type Dispatch, type Ref } from 'react';

import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/field';

import type { DraftErrors, EditorAction, QuestionDraft, QuestionField } from './question-set-draft';

interface QuestionEditorProps {
  question: QuestionDraft;
  /** 何問目か（0始まり） */
  index: number;
  /** 問題の数。端の問題の並べ替えと、最後の1問を消すことを止める */
  count: number;
  /** 下書き全体の誤り。この問題の場所（questions.<index>.*）のものだけを出す */
  errors: DraftErrors;
  dispatch: Dispatch<EditorAction>;
  /** 呼ぶ側が、操作や保存の誤りのあとに、この問題の中の欄へフォーカスを移すときに使う */
  ref?: Ref<QuestionEditorHandle>;
}

export interface QuestionEditorHandle {
  focus: (field: QuestionField) => void;
}

/** 選択肢の番号の丸。回答者画面の早押しパネルと同じ色にする。Tailwind はクラス名を文字のまま探すので、書き出しておく */
const choiceBadge = [
  'bg-choice-1 text-choice-1-foreground',
  'bg-choice-2 text-choice-2-foreground',
  'bg-choice-3 text-choice-3-foreground',
  'bg-choice-4 text-choice-4-foreground',
] as const;

/**
 * 選択肢の欄に出す、入れる値の例（番号ごと）。問題文の例「部長の十八番は？」の答えにそろえる。
 * placeholder は名前の代わりにならないので、欄の名前は aria-label の「選択肢N」のまま
 */
const choiceExamples = ['例: 演歌', '例: アニソン', '例: 洋楽ロック', '例: 歌わない'] as const;

/** 1問の編集（F4・F9）。問題文・2〜4個の選択肢・正解・制限時間を入れ、並べ替えと消すもここから行う */
export function QuestionEditor({ question, index, count, errors, dispatch, ref }: QuestionEditorProps) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const choiceInputs = useRef<(HTMLInputElement | null)[]>([]);
  const firstRadio = useRef<HTMLInputElement>(null);
  const limit = useRef<HTMLInputElement>(null);
  const moveUp = useRef<HTMLButtonElement>(null);
  const moveDown = useRef<HTMLButtonElement>(null);
  // Field は id を自分で作るので、欄は id ではなく ref で指す
  useImperativeHandle(ref, () => ({
    focus(field) {
      const targets = { heading, text, correct: firstRadio, limit, moveUp, moveDown };
      (typeof field === 'object' ? choiceInputs.current[field.choice] : targets[field].current)?.focus();
    },
  }));
  const number = index + 1;
  const errorOf = (place: string) => errors[`questions.${index}.${place}`];
  const hasError = Object.keys(errors).some((key) => key.startsWith(`questions.${index}.`));
  const textError = errorOf('text');
  const correctError = errorOf('correctIndex') ?? errorOf('choices');
  const limitError = errorOf('limitMs');

  return (
    <li
      aria-labelledby={`${id}-heading`}
      className={`rounded-panel bg-card p-5 ${hasError ? 'border-2 border-destructive' : 'border border-border'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* 前の問題を消したときの行き先。tabIndex={-1} で Tab の順番には入れず、スクリプトからだけ受ける */}
        <h2 ref={heading} id={`${id}-heading`} tabIndex={-1} className="text-heading font-bold focus-target">
          第{number}問
        </h2>
        {/* 間はボタンの左右の余白（px-4）でとる。gap を足すと、下線の文字どうしが離れすぎる。
            -mx-4 で両端の余白を外へ出し、文字の端を見出しとカードの内側にそろえる */}
        <div className="-mx-4 flex items-center">
          <Button
            ref={moveUp}
            variant="link"
            size="sm"
            aria-label={`第${number}問を上へ`}
            disabled={index === 0}
            onClick={() => dispatch({ type: 'moveQuestion', index, offset: -1 })}
          >
            上へ
          </Button>
          <Button
            ref={moveDown}
            variant="link"
            size="sm"
            aria-label={`第${number}問を下へ`}
            disabled={index === count - 1}
            onClick={() => dispatch({ type: 'moveQuestion', index, offset: 1 })}
          >
            下へ
          </Button>
          <Button
            variant="link"
            size="sm"
            disabled={count <= 1}
            onClick={() => dispatch({ type: 'removeQuestion', index })}
            className="text-destructive"
          >
            この問題を消す
          </Button>
        </div>
      </div>

      <Field label="問題文" error={textError} className="mt-item">
        <Textarea
          ref={text}
          rows={2}
          value={question.text}
          placeholder="例: 部長の十八番は？"
          onChange={(event) => dispatch({ type: 'setText', index, text: event.target.value })}
        />
      </Field>

      <fieldset
        className="mt-cluster"
        aria-describedby={correctError === undefined ? undefined : `${id}-correct-error`}
      >
        {/* 大きさと太さは Field のラベルにそろえる。text-label は1行用（行の高さ 1）で、390 px で折り返すと行が詰まるので text-body にする */}
        <legend className="text-body font-bold">
          選択肢と正解{' '}
          <span className="font-normal text-muted-foreground">
            （{MIN_CHOICES}〜{MAX_CHOICES}個。正解を1つ選ぶ）
          </span>
        </legend>
        {correctError !== undefined && <FieldError id={`${id}-correct-error`} message={correctError} />}
        {/* grid-cols-1 は minmax(0, 1fr)。列を指さないと auto の列になり、スマホの幅で入力欄が元の幅より縮まずにはみ出す。
            スマホでは1つの選択肢が2段になるので、選択肢の間を段の間より広げ、どの欄の「正解」「消す」かを見分けられるようにする */}
        <div className="mt-2 grid grid-cols-1 gap-item md:gap-2">
          {question.choices.map((choice, choiceIndex) => {
            const choiceNumber = choiceIndex + 1;
            const choiceError = errorOf(`choices.${choiceIndex}`);
            return (
              // 選択肢は並べ替えないので、番号を key にしてよい
              <div key={choiceIndex}>
                {/* スマホの幅では、正解と消すを欄の下の段へ回し、欄を行いっぱいに広げて入れた値を読めるようにする。
                    下の段は欄の幅にそろえ、正解を左、消すを右に離して、正解を押すつもりで消すを押さないようにする。
                    広い画面では3列目に戻し、1段に並べる */}
                <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 md:grid-cols-[auto_minmax(0,1fr)_auto]">
                  <span
                    aria-hidden="true"
                    className={`grid size-9 place-items-center rounded-full font-bold ${choiceBadge[choiceIndex]}`}
                  >
                    {choiceNumber}
                  </span>
                  {/* 見えるラベルは番号の丸なので、Field の外に置いて aria-label で名付け、誤りも自分でつなぐ */}
                  <Input
                    ref={(element) => {
                      choiceInputs.current[choiceIndex] = element;
                    }}
                    aria-label={`選択肢${choiceNumber}`}
                    value={choice}
                    placeholder={choiceExamples[choiceIndex]}
                    onChange={(event) => dispatch({ type: 'setChoice', index, choiceIndex, text: event.target.value })}
                    aria-invalid={choiceError !== undefined}
                    aria-describedby={choiceError === undefined ? undefined : `${id}-choice-${choiceIndex}-error`}
                  />
                  <div className="col-start-2 flex items-center justify-between gap-3 md:col-start-3">
                    <label
                      className={`flex shrink-0 items-center gap-1.5 text-note ${question.correctIndex === choiceIndex ? 'font-bold' : ''}`}
                    >
                      <input
                        ref={choiceIndex === 0 ? firstRadio : undefined}
                        type="radio"
                        name={`${id}-correct`}
                        aria-label={`選択肢${choiceNumber}を正解にする`}
                        checked={question.correctIndex === choiceIndex}
                        onChange={() => dispatch({ type: 'setCorrect', index, choiceIndex })}
                        className="size-4 accent-primary"
                      />
                      正解
                    </label>
                    {/* -mr-4: スマホでは「消す」の文字の端を欄の右端にそろえる（ボタンの左右の余白 px-4 を外へ出す） */}
                    <Button
                      variant="link"
                      size="sm"
                      aria-label={`選択肢${choiceNumber}を消す`}
                      disabled={question.choices.length <= MIN_CHOICES}
                      onClick={() => dispatch({ type: 'removeChoice', index, choiceIndex })}
                      className="-mr-4 md:mr-0"
                    >
                      消す
                    </Button>
                  </div>
                </div>
                {choiceError !== undefined && (
                  <FieldError id={`${id}-choice-${choiceIndex}-error`} message={choiceError} indent />
                )}
              </div>
            );
          })}
        </div>
        {question.choices.length < MAX_CHOICES ? (
          // 破線: まだない選択肢の置き場所に見せる（「問題を追加」と同じ）
          <Button
            variant="outline"
            size="sm"
            onClick={() => dispatch({ type: 'addChoice', index })}
            className="mt-3 border-dashed"
          >
            選択肢を追加
          </Button>
        ) : (
          <p className="mt-3 text-note text-muted-foreground">選択肢は{MAX_CHOICES}つまでです</p>
        )}
      </fieldset>

      <Field label="制限時間" hint="受付を始めてからの時間" error={limitError} className="mt-cluster">
        {/* Input は context からつなぎを受け取るので、単位と並べるために包んでもよい */}
        <div className="flex items-center gap-related">
          <Input
            ref={limit}
            type="number"
            inputMode="numeric"
            min={MIN_LIMIT_MS / 1000}
            max={MAX_LIMIT_MS / 1000}
            step={1}
            value={question.limitSeconds}
            onChange={(event) => dispatch({ type: 'setLimit', index, limitSeconds: event.target.value })}
            className="w-24 text-right tabular-nums"
          />
          <span>秒</span>
        </div>
      </Field>
    </li>
  );
}

/**
 * Field の外の誤り（選択肢と、選択肢と正解のまとまり）。aria-describedby から id で指す。見た目は Field の誤りにそろえる。
 * role="alert" は付けない。保存を押したときは帯の「直すところがあります」が知らせ、選択肢ごとに読み上げると多すぎる
 */
function FieldError({ id, message, indent = false }: { id: string; message: string; indent?: boolean }) {
  return (
    <p id={id} className={`mt-related font-bold text-destructive ${indent ? 'pl-12' : ''}`}>
      {message}
    </p>
  );
}
