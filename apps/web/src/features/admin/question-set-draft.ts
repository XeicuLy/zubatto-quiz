import {
  CHOICE_COMMENT_MAX_LENGTH,
  DEFAULT_LIMIT_MS,
  MAX_CHOICES,
  MAX_LIMIT_MS,
  MAX_QUESTIONS,
  MIN_CHOICES,
  MIN_LIMIT_MS,
  questionSetSchema,
  type Question,
  type QuestionSet,
  type QuestionSetDetail,
} from '@zubatto-quiz/protocol';

/**
 * 問題セットの編集画面（F4・F7・F9）の下書き。保存する形（QuestionSetInput）とは別に持つ。
 * - 正解をまだ選んでいない問題を表すため、correctIndex は null を許す
 * - 制限時間は入力欄の文字列のまま秒で持つ。空や小数も入れられ、確かめるときにミリ秒へ直す
 *
 * 検査の規則は持たない。保存の前に protocol の questionSetSchema に通し、サーバー（T15）と同じ規則で確かめる
 */
export interface QuestionDraft {
  /** React の key。並べ替えても入力欄の状態がほかの問題へずれないようにする。保存はしない */
  key: string;
  text: string;
  choices: string[];
  correctIndex: number | null;
  limitSeconds: string;
  /** 選択肢ごとのコメント（F20）。いつも choices と同じ長さで、空文字はコメントなし。選択肢と一緒に足し、消す */
  choiceComments: string[];
  /**
   * コメントの欄を開いているか。書く人は少ないので、ふだんは閉じておく。保存はしない。
   * 閉じているときは、コメントはいつも全部空にする。隠したまま保存され、知らないうちに投影に出ることがないようにするため
   */
  commentsOpen: boolean;
}

export interface QuestionSetDraft {
  title: string;
  questions: QuestionDraft[];
}

let nextKey = 0;

/** 問題の key を作る。reducer の外で呼び、reducer を純粋なままにする */
export function newQuestionKey(): string {
  nextKey += 1;
  return `question-${nextKey}`;
}

export function draftOf(detail: QuestionSetDetail): QuestionSetDraft {
  return {
    title: detail.title,
    questions: detail.questions.map((question) => {
      const choiceComments = question.choiceComments ? [...question.choiceComments] : question.choices.map(() => '');
      return {
        key: newQuestionKey(),
        text: question.text,
        choices: [...question.choices],
        correctIndex: question.correctIndex,
        limitSeconds: String(question.limitMs / 1000),
        choiceComments,
        // 書いたコメントが見えるよう、コメントのある問題は欄を開いておく
        commentsOpen: choiceComments.some(isWritten),
      };
    }),
  };
}

/** コメントを1つでも書いているか。閉じる前に確かめるかどうかを決める。空白だけのものは送らないので、書いていないのと同じ */
export function hasChoiceComments(question: QuestionDraft): boolean {
  return question.choiceComments.some(isWritten);
}

const isWritten = (comment: string) => comment.trim() !== '';

/** 足したばかりの問題。正解は、ホストが選ぶまで決めない */
export function newQuestion(key: string): QuestionDraft {
  return {
    key,
    text: '',
    choices: Array.from({ length: MIN_CHOICES }, () => ''),
    correctIndex: null,
    limitSeconds: String(DEFAULT_LIMIT_MS / 1000),
    choiceComments: Array.from({ length: MIN_CHOICES }, () => ''),
    commentsOpen: false,
  };
}

/**
 * 「問題セットを作る」（/admin/sets/new）で始める下書き。名前は空で、足したばかりと同じ1問だけを持つ。
 * サーバーは空のセットを受け付けないので、最初の保存までは画面の中だけにある
 */
export function emptyDraft(): QuestionSetDraft {
  return { title: '', questions: [newQuestion(newQuestionKey())] };
}

export type EditorAction =
  | { type: 'setTitle'; title: string }
  | { type: 'setText'; index: number; text: string }
  | { type: 'setChoice'; index: number; choiceIndex: number; text: string }
  | { type: 'addChoice'; index: number }
  | { type: 'removeChoice'; index: number; choiceIndex: number }
  | { type: 'setCorrect'; index: number; choiceIndex: number }
  | { type: 'setLimit'; index: number; limitSeconds: string }
  | { type: 'toggleComments'; index: number }
  | { type: 'setChoiceComment'; index: number; choiceIndex: number; text: string }
  | { type: 'addQuestion'; key: string }
  | { type: 'removeQuestion'; index: number }
  | { type: 'moveQuestion'; index: number; offset: -1 | 1 };

/**
 * 下書きを1操作ぶん進める。数の上限と下限（選択肢は2〜4個、問題は1〜100問）を外れる操作は、
 * 同じ state を返して何もしない。画面のボタンも押せなくするが、ここでも守る
 */
export function editorReducer(state: QuestionSetDraft, action: EditorAction): QuestionSetDraft {
  switch (action.type) {
    case 'setTitle':
      return { ...state, title: action.title };
    case 'setText':
      return updateQuestion(state, action.index, (question) => ({ ...question, text: action.text }));
    case 'setChoice':
      return updateQuestion(state, action.index, (question) => ({
        ...question,
        choices: question.choices.map((choice, i) => (i === action.choiceIndex ? action.text : choice)),
      }));
    case 'addChoice':
      return updateQuestion(state, action.index, (question) =>
        question.choices.length >= MAX_CHOICES
          ? question
          : { ...question, choices: [...question.choices, ''], choiceComments: [...question.choiceComments, ''] },
      );
    case 'removeChoice':
      return updateQuestion(state, action.index, (question) =>
        question.choices.length <= MIN_CHOICES
          ? question
          : {
              ...question,
              choices: question.choices.filter((_, i) => i !== action.choiceIndex),
              choiceComments: question.choiceComments.filter((_, i) => i !== action.choiceIndex),
              correctIndex: correctIndexAfterRemoving(question.correctIndex, action.choiceIndex),
            },
      );
    case 'setCorrect':
      return updateQuestion(state, action.index, (question) => ({ ...question, correctIndex: action.choiceIndex }));
    case 'setLimit':
      return updateQuestion(state, action.index, (question) => ({ ...question, limitSeconds: action.limitSeconds }));
    case 'toggleComments':
      // 閉じるときは消す。中身があるときの確かめは画面が先に済ませる
      return updateQuestion(state, action.index, (question) =>
        question.commentsOpen
          ? { ...question, commentsOpen: false, choiceComments: question.choices.map(() => '') }
          : { ...question, commentsOpen: true },
      );
    case 'setChoiceComment':
      return updateQuestion(state, action.index, (question) => ({
        ...question,
        choiceComments: question.choiceComments.map((comment, i) => (i === action.choiceIndex ? action.text : comment)),
      }));
    case 'addQuestion':
      return state.questions.length >= MAX_QUESTIONS
        ? state
        : { ...state, questions: [...state.questions, newQuestion(action.key)] };
    case 'removeQuestion':
      return state.questions.length <= 1
        ? state
        : { ...state, questions: state.questions.filter((_, i) => i !== action.index) };
    case 'moveQuestion': {
      const to = action.index + action.offset;
      if (to < 0 || to >= state.questions.length) {
        return state;
      }
      const questions = [...state.questions];
      [questions[action.index], questions[to]] = [questions[to]!, questions[action.index]!];
      return { ...state, questions };
    }
  }
}

/** index 番目の問題だけを置き換える。何も変えなければ同じ state を返す */
function updateQuestion(
  state: QuestionSetDraft,
  index: number,
  update: (question: QuestionDraft) => QuestionDraft,
): QuestionSetDraft {
  const current = state.questions[index];
  if (current === undefined) {
    return state;
  }
  const next = update(current);
  return next === current
    ? state
    : { ...state, questions: state.questions.map((question, i) => (i === index ? next : question)) };
}

/**
 * removed 番目（0始まり）の選択肢を消したあとの、正解の番号。
 * 正解だった選択肢が残るなら、消したあとも同じ選択肢を正解にしておく
 */
export function correctIndexAfterRemoving(correctIndex: number | null, removed: number): number | null {
  if (correctIndex === null) {
    return null;
  }
  // 正解だった選択肢を消したので、正解はまだ選ばれていない状態に戻す
  if (correctIndex === removed) {
    return null;
  }
  // 消したのが正解より前なので、正解の選択肢が1つ前へ詰まる
  if (correctIndex > removed) {
    return correctIndex - 1;
  }
  // 消したのが正解より後ろなので、正解の番号は変わらない
  return correctIndex;
}

/** 場所（'questions.1.correctIndex' のような zod の path をつないだもの）ごとの、画面に出す誤り */
export type DraftErrors = Record<string, string>;

export type DraftValidation = { ok: true; input: QuestionSet } | { ok: false; errors: DraftErrors };

/**
 * 下書きを protocol の questionSetSchema で確かめる。通れば、前後の空白を除いた保存する値を返す。
 * 通らなければ、場所ごとに最初の誤りを1つだけ、日本語にして返す
 */
export function validateDraft(draft: QuestionSetDraft): DraftValidation {
  const result = questionSetSchema.safeParse({
    title: draft.title,
    questions: draft.questions.map((question) => ({
      text: question.text,
      choices: question.choices,
      correctIndex: question.correctIndex,
      // 空の欄は0秒になり、5秒より短いとして断られる
      limitMs: Number(question.limitSeconds) * 1000,
      choiceComments: question.choiceComments,
    })),
  });
  if (result.success) {
    return { ok: true, input: { ...result.data, questions: result.data.questions.map(withoutEmptyComments) } };
  }
  const errors: DraftErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.');
    errors[key] ??= messageOf(issue.path, issue.code);
  }
  return { ok: false, errors };
}

/**
 * コメントが全部空なら、choiceComments を送らない。空かどうかは、zod が前後の空白を除いたあとの値で決める。
 * サーバーも全部空なら NULL にそろえるが、コメントを書かない大半の問題で空の配列を送らずに済む
 */
function withoutEmptyComments({ choiceComments, ...question }: Question): Question {
  return choiceComments?.some((comment) => comment !== '') ? { ...question, choiceComments } : question;
}

/** 場所の最後の名前と、長すぎる（too_big）かで文言を選ぶ。それ以外の誤り（空・型）は「入れてください」にする */
function messageOf(path: PropertyKey[], code: string): string {
  const field = path.at(-1);
  const tooLong = code === 'too_big';
  if (path.length === 1 && field === 'title') {
    return tooLong ? '問題セットの名前は100文字までです。' : '問題セットの名前を入れてください。';
  }
  if (path.length === 1) {
    return `問題は1〜${MAX_QUESTIONS}問にしてください。`;
  }
  if (field === 'text') {
    return tooLong ? '問題文は1,000文字までです。' : '問題文を入れてください。';
  }
  if (field === 'choices') {
    return `選択肢は${MIN_CHOICES}〜${MAX_CHOICES}個にしてください。`;
  }
  if (path.at(-2) === 'choices') {
    return tooLong ? '選択肢は100文字までです。' : '選択肢を入れてください。';
  }
  // コメントは空でもよいので、誤りは2つだけ。改行などは regex（invalid_format）、長さはコードポイントで数える refine（custom）で断られる
  if (path.at(-2) === 'choiceComments') {
    return code === 'invalid_format'
      ? 'コメントに改行やタブは入れられません。'
      : `コメントは${CHOICE_COMMENT_MAX_LENGTH}字までです。`;
  }
  if (field === 'correctIndex') {
    return '正解を1つ選んでください。';
  }
  return `制限時間は${MIN_LIMIT_MS / 1000}〜${MAX_LIMIT_MS / 1000}秒の整数で入れてください。`;
}

/** 保存の帯に出す、直すところの一覧。誤りがなければ null */
export function errorSummaryOf(errors: DraftErrors): string | null {
  const keys = Object.keys(errors);
  if (keys.length === 0) {
    return null;
  }
  const questionNumbers = [...new Set(keys.flatMap((key) => /^questions\.(\d+)\./.exec(key)?.[1] ?? []).map(Number))];
  questionNumbers.sort((a, b) => a - b);
  const places = [
    ...(keys.includes('title') ? ['問題セットの名前'] : []),
    ...questionNumbers.map((index) => `第${index + 1}問`),
  ];
  return `${places.join('・')}に直すところがあります`;
}

/**
 * 1問の中の、フォーカスを移す先。choice は選択肢の欄、comment はそのコメントの欄（どちらも0始まりの番号）、
 * correct は正解のまとまりの最初のラジオ。comments はコメントの欄を開け閉めするボタン。
 * heading（第N問の見出し）と moveUp・moveDown（上へ・下へ）は、押したボタンが消えるか押せなくなったときの行き先
 */
export type QuestionField =
  | 'heading'
  | 'text'
  | 'correct'
  | 'limit'
  | 'moveUp'
  | 'moveDown'
  | 'comments'
  | { choice: number }
  | { comment: number };

/** 編集画面の中の、フォーカスを移す先。問題は位置ではなく key で指し、並べ替えや削除のあとでも同じ問題を指す */
export type EditorFocus = 'title' | { key: string; field: QuestionField };

/**
 * 操作のあとの、フォーカスの行き先。editorReducer を通す前の下書きと、同じ操作から決める。動かさないときは null。
 * - 足したら、足した欄へ移し、続けて書けるようにする
 * - 消したら、押したボタンは行ごと消える。同じ位置に来たもの（最後なら1つ前）へ移す。問題は見出しへ移し、
 *   「この問題を消す」には移さない。Enter を続けて押すと、次の問題まで消えてしまうため
 * - 並べ替えると、React が行の DOM を動かし、中のフォーカスが外れる。動いた問題の押したボタンへ移し直す。
 *   端に着いて押せなくなったら、同じ問題の反対のボタンへ移す
 * - コメントの欄を開いたら、最初のコメントの欄へ移し、続けて書けるようにする。閉じたら、欄は消えるので開け閉めのボタンへ移す
 * 上限・下限・端の外で何も変わらない操作と、欄に打つ操作は、フォーカスを動かさない
 */
export function focusAfter(state: QuestionSetDraft, action: EditorAction): EditorFocus | null {
  switch (action.type) {
    case 'addQuestion':
      return state.questions.length >= MAX_QUESTIONS ? null : { key: action.key, field: 'text' };
    case 'addChoice': {
      const question = state.questions[action.index];
      return question === undefined || question.choices.length >= MAX_CHOICES
        ? null
        : { key: question.key, field: { choice: question.choices.length } };
    }
    case 'removeQuestion': {
      const next = state.questions[action.index + 1] ?? state.questions[action.index - 1];
      return next === undefined ? null : { key: next.key, field: 'heading' };
    }
    case 'removeChoice': {
      const question = state.questions[action.index];
      if (question === undefined || question.choices.length <= MIN_CHOICES) {
        return null;
      }
      const lastAfterRemoving = question.choices.length - 2;
      return { key: question.key, field: { choice: Math.min(action.choiceIndex, lastAfterRemoving) } };
    }
    case 'toggleComments': {
      const question = state.questions[action.index];
      if (question === undefined) {
        return null;
      }
      return { key: question.key, field: question.commentsOpen ? 'comments' : { comment: 0 } };
    }
    case 'moveQuestion': {
      const question = state.questions[action.index];
      const to = action.index + action.offset;
      const last = state.questions.length - 1;
      if (question === undefined || to < 0 || to > last) {
        return null;
      }
      const up = action.offset < 0;
      const atEdge = up ? to === 0 : to === last;
      const pressed = up ? 'moveUp' : 'moveDown';
      const opposite = up ? 'moveDown' : 'moveUp';
      return { key: question.key, field: atEdge ? opposite : pressed };
    }
    default:
      return null;
  }
}

/**
 * 保存を押して誤りが出たときの、フォーカスの行き先。画面の上から最初の誤りの欄を選ぶ。
 * 1問の中では、問題文・選択肢（とその下のコメント）・正解・制限時間の順。正解の誤り（と選択肢の数の誤り）はまとまりの説明なので、最初のラジオへ移す
 */
export function firstErrorFocus(draft: QuestionSetDraft, errors: DraftErrors): EditorFocus | null {
  if (errors.title !== undefined) {
    return 'title';
  }
  for (const [index, question] of draft.questions.entries()) {
    const field = firstErrorFieldOf(question, (place) => errors[`questions.${index}.${place}`] !== undefined);
    if (field !== null) {
      return { key: question.key, field };
    }
  }
  return null;
}

/** 1問の中で、上から最初の誤りの欄。has は、その問題の中の場所（'text'、'choices.1' など）に誤りがあるか */
function firstErrorFieldOf(question: QuestionDraft, has: (place: string) => boolean): QuestionField | null {
  if (has('text')) {
    return 'text';
  }
  // コメントの欄は、その選択肢の欄の下にある。選択肢ごとに、欄・コメントの順に見る
  for (const choice of question.choices.keys()) {
    if (has(`choices.${choice}`)) {
      return { choice };
    }
    if (has(`choiceComments.${choice}`)) {
      return { comment: choice };
    }
  }
  if (has('correctIndex') || has('choices')) {
    return 'correct';
  }
  if (has('limitMs')) {
    return 'limit';
  }
  return null;
}
