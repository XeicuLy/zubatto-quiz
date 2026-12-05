import { Link, useLocation, useMatch, useRouterState } from '@tanstack/react-router';
import { MAX_QUESTION_SETS_PER_HOST, MAX_QUESTIONS, type QuestionSetDetail } from '@zubatto-quiz/protocol';
import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, Input } from '@/components/ui/field';
import { ActionError, LoginLink } from '@/shared/feedback/ActionError';

import {
  draftOf,
  editorReducer,
  emptyDraft,
  errorSummaryOf,
  firstErrorFocus,
  focusAfter,
  newQuestionKey,
  type EditorAction,
  validateDraft,
  type EditorFocus,
} from './question-set-draft';
import { QuestionEditor, type QuestionEditorHandle } from './QuestionEditor';
import { useHeightVariable } from './use-height-variable';
import { type SaveIntent, useQuestionSetSave } from './use-question-set-save';

interface QuestionSetEditorProps {
  /** 開いたときに読んだ問題セット。下書きは、これから1回だけ作る。まだ作っていない問題セットでは undefined（空の下書きから始める） */
  initial: QuestionSetDetail | undefined;
}

/** 下書きの始め。読んだ問題セットがあればその内容で、なければ空で始める */
const initialDraft = (initial: QuestionSetDetail | undefined) =>
  initial === undefined ? emptyDraft() : draftOf(initial);

/**
 * 問題セットの作成と編集（F4・F7・F9）。下書きは画面の中だけで持ち、「保存する」か「保存して一覧へ」で丸ごと送る。
 * まだ作っていない問題セットは空の下書きで始め、最初の保存で作る（POST）。そのあとは書き換える（PUT）。
 * 2つのボタンの違いは、保存できたあとに一覧へ移るかどうかだけ。保存の流れと離れる前の確かめは useQuestionSetSave が持つ。
 *
 * 誤りは、初めて保存を押したときに出し、以後は直すたびに出し直す。打ち始めから赤くしないため。
 * 保存していない変更があるうちは、画面を離れる前に確かめる（経路の移動とタブを閉じる操作の両方）。
 * 管理画面の中の移動は、保存の帯の中身を ConfirmDialog に入れ替えて確かめる。画面を覆わないので、書いた内容を見ながら選べる
 */
export function QuestionSetEditor({ initial }: QuestionSetEditorProps) {
  const [draft, dispatch] = useReducer(editorReducer, initial, initialDraft);
  const [showErrors, setShowErrors] = useState(false);
  const { save, dirty, blocker, isPending, error } = useQuestionSetSave({ setId: initial?.id, draft });
  const saveButton = useRef<HTMLButtonElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  // 問題ごとの欄へフォーカスを移す口。key で引くので、並べ替えや削除のあとでも同じ問題を指す
  const questionEditors = useRef(new Map<string, QuestionEditorHandle>());
  const saveBar = useRef<HTMLDivElement>(null);
  useHeightVariable(saveBar, '--fixed-bar-height');
  const focusSave = useLocation({ select: (location) => location.state.focusSave === true });
  // 保存して移るあいだ（移った先の loader が読んでいるあいだ）も、この画面は残る。ここで打った分は、保存済みとして移り始めたあとなので
  // 確かめも出ずに消える。移り終えるまで、画面ごと inert にして打てなくする。保存せずに離れるときも、打った分は消えるので同じにする。
  // 行き先（state.location）がこの画面の経路と違うあいだだけにする。移った先の画面も、描いた時点ではまだ pending を読むので、
  // pending だけで決めると自分まで inert になる。ブラウザは inert の中へフォーカスを移せず、「保存する」へのフォーカス（focusSave）も、
  // 画面を移ったあとの見出しへのフォーカスも黙って失敗する（#334）
  const ownPath = useMatch({ strict: false, select: (match) => match.pathname });
  const leaving = useRouterState({
    select: (state) => state.status === 'pending' && state.location.pathname !== ownPath,
  });

  // 新しい問題セットを「保存する」で作ると、この画面へ置き換えて移り、画面が作り直される。押したボタンは消えるので、
  // 同じ場所にある「保存する」へフォーカスを移し、続けて書けるようにする。もう一度押されても書き換える（PUT）だけ。
  // state はこの画面にいるあいだ変わらないので、移したあとに打っている欄からフォーカスを奪うことはない
  useLayoutEffect(() => {
    if (focusSave) {
      saveButton.current?.focus();
    }
  }, [focusSave]);

  const validation = validateDraft(draft);
  const errors = showErrors && !validation.ok ? validation.errors : {};
  const errorSummary = errorSummaryOf(errors);

  function focusOn(target: EditorFocus | null) {
    if (target === 'title') {
      titleInput.current?.focus();
    } else if (target !== null) {
      questionEditors.current.get(target.key)?.focus(target.field);
    }
  }

  // 編集の操作。押したボタンが消えるか押せなくなる操作と、足す操作では、描いてから行き先へフォーカスを移す（focusAfter）。
  // 欄に打つ操作は行き先がないので、flushSync を通さない
  function edit(action: EditorAction) {
    const target = focusAfter(draft, action);
    if (target === null) {
      dispatch(action);
      return;
    }
    flushSync(() => dispatch(action));
    focusOn(target);
  }

  function handleSave(intent: SaveIntent) {
    // 誤りがあれば、どちらのボタンでも送らず、移らない。誤りを描いてから、上から最初の誤りの欄へフォーカスを移す。
    // 欄の誤りは説明としてつながっているので、移った先で読まれ、そのまま直せる。長い問題セットでも欄を探さずに済む
    if (!validation.ok) {
      flushSync(() => setShowErrors(true));
      focusOn(firstErrorFocus(draft, validation.errors));
      return;
    }
    setShowErrors(true);
    save(validation.input, intent);
  }

  return (
    <>
      {/* 下の余白は、固定した保存の帯の高さ（useHeightVariable が測る）にまとまりの間をたしたもの。帯は中身と幅で高さが変わる */}
      <main
        inert={leaving}
        className="mx-auto max-w-4xl px-5 pt-6 pb-[calc(var(--fixed-bar-height,0px)+var(--spacing-cluster))]"
      >
        <Link to="/admin" className="font-bold underline focus-visible:outline-2 focus-visible:outline-ring">
          問題セットの一覧に戻る
        </Link>
        <h1 tabIndex={-1} className="mt-6 text-title font-bold focus-target">
          {initial === undefined ? '問題セットを作る' : '問題セットの編集'}
        </h1>

        <Field label="問題セットの名前" error={errors.title} className="mt-cluster">
          {/* 一覧やホストの画面に出る名前なので、問題の入力欄より大きく太く出す */}
          <Input
            ref={titleInput}
            value={draft.title}
            placeholder="例: 2026 内輪クイズ"
            onChange={(event) => dispatch({ type: 'setTitle', title: event.target.value })}
            className="text-heading font-bold"
          />
        </Field>

        <ol className="mt-10 grid grid-cols-1 gap-6">
          {draft.questions.map((question, index) => (
            <QuestionEditor
              key={question.key}
              ref={(handle) => {
                if (handle === null) {
                  return;
                }
                questionEditors.current.set(question.key, handle);
                return () => {
                  questionEditors.current.delete(question.key);
                };
              }}
              question={question}
              index={index}
              count={draft.questions.length}
              errors={errors}
              dispatch={edit}
            />
          ))}
        </ol>

        {draft.questions.length < MAX_QUESTIONS ? (
          // 破線: まだない問題の置き場所に見せる
          <Button
            variant="outline"
            onClick={() => edit({ type: 'addQuestion', key: newQuestionKey() })}
            className="mt-6 w-full border-dashed"
          >
            問題を追加
          </Button>
        ) : (
          <p className="mt-6 text-center text-note text-muted-foreground">問題は{MAX_QUESTIONS}問までです</p>
        )}
      </main>

      {/* 保存の帯。長い問題セットでも、どこからでも押せるよう画面の下に固定する */}
      <div
        ref={saveBar}
        inert={leaving}
        className="fixed inset-x-0 bottom-0 border-t border-border bg-card/95 backdrop-blur"
      >
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-start gap-x-4 gap-y-2 px-5 py-3 lg:justify-end">
          {blocker.status === 'blocked' ? (
            // 押し間違えても書いた内容が消えない「編集に戻る」に、初めからフォーカスする
            <ConfirmDialog
              title="保存していない変更があります"
              detail="このまま離れると、書いた内容は消えます。"
              confirmLabel="保存せずに離れる"
              cancelLabel="編集に戻る"
              onConfirm={blocker.proceed}
              onCancel={blocker.reset}
              className="w-full"
            />
          ) : (
            <>
              <SaveStatus errorSummary={errorSummary} isPending={isPending} error={error} dirty={dirty} />
              {/* 書き終えて一覧で部屋を作る流れが本筋なので、「保存して一覧へ」を主にする。「保存する」は書く途中の保存。
                  2つを1つの箱に包み、折り返すときもボタンの間では割れないようにする。スマホでは文を上の段に置き、
                  ボタンは幅を分け合って親指で押しやすくする（同じ帯に出る ConfirmDialog と同じ形と切り替えの幅） */}
              <div className="flex w-full gap-item lg:w-auto">
                <Button
                  ref={saveButton}
                  variant="outline"
                  onClick={() => handleSave('stay')}
                  pending={isPending}
                  className="flex-1 lg:flex-none"
                >
                  保存する
                </Button>
                <Button onClick={() => handleSave('list')} pending={isPending} className="flex-1 lg:flex-none">
                  保存して一覧へ
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

interface SaveStatusProps {
  errorSummary: string | null;
  isPending: boolean;
  error: Error | null;
  dirty: boolean;
}

/**
 * 保存の帯の左に出す、いまの状態。直すところ・保存中・保存の失敗・保存していない変更の順に1つだけ出す。
 * 保存できたことは toast（notify）が知らせるので、ここには出さない。出すと2回読まれる
 */
function SaveStatus({ errorSummary, isPending, error, dirty }: SaveStatusProps) {
  if (errorSummary !== null) {
    return (
      <p role="alert" className="text-body font-bold text-destructive">
        {errorSummary}
      </p>
    );
  }
  if (isPending) {
    return (
      <p role="status" className="text-note text-muted-foreground">
        保存しています…
      </p>
    );
  }
  if (error !== null) {
    return (
      <ActionError
        error={error}
        failed="保存できませんでした。もう一度押してください。"
        // この画面でログインし直すと、GitHub へ移るあいだに下書きが消える。別のタブでログインすれば Cookie が共有される
        unauthorized={
          <>
            ログインが切れました。<LoginLink newTab>別のタブでログインし直して</LoginLink>
            から、もう一度保存してください。
          </>
        }
        notFound="この問題セットは消されているため、保存できません。"
        // 一覧へ移ると下書きが消えるので、ログインし直すときと同じく、別のタブで消してもらう
        limitReached={
          <>
            問題セットは{MAX_QUESTION_SETS_PER_HOST}個までしか作れません。
            <a href="/admin" target="_blank" rel="noopener" className="underline">
              別のタブで一覧を開いて
            </a>
            、使わない問題セットを消してから、もう一度保存してください。
          </>
        }
      />
    );
  }
  if (dirty) {
    return <p className="text-note text-muted-foreground">保存していない変更があります</p>;
  }
  return null;
}
