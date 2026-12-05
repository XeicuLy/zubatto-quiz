import { MAX_CHOICES, MAX_QUESTIONS, type QuestionSetDetail } from '@zubatto-quiz/protocol';
import { describe, expect, it } from 'vitest';

import {
  correctIndexAfterRemoving,
  draftOf,
  editorReducer,
  emptyDraft,
  errorSummaryOf,
  firstErrorFocus,
  focusAfter,
  hasChoiceComments,
  newQuestion,
  validateDraft,
  type DraftErrors,
  type QuestionDraft,
  type QuestionSetDraft,
} from './question-set-draft';

const DETAIL: QuestionSetDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '2026 内輪クイズ',
  questions: [
    { text: '部長の十八番は？', choices: ['演歌', 'アニソン', '洋楽ロック'], correctIndex: 1, limitMs: 10_000 },
    { text: 'ポトス太郎は夏を越せた？', choices: ['越せた', '枯れた'], correctIndex: 0, limitMs: 5_000 },
  ],
};

function question(overrides: Partial<QuestionDraft> = {}): QuestionDraft {
  const choices = overrides.choices ?? ['A', 'B'];
  return {
    key: 'q',
    text: '問題文',
    choices,
    correctIndex: 0,
    limitSeconds: '10',
    choiceComments: choices.map(() => ''),
    commentsOpen: false,
    ...overrides,
  };
}

function draftWith(...questions: QuestionDraft[]): QuestionSetDraft {
  return { title: '内輪クイズ', questions };
}

describe('draftOf', () => {
  it('保存した問題セットを、制限時間を秒にして下書きにする', () => {
    const draft = draftOf(DETAIL);

    expect(draft.title).toBe(DETAIL.title);
    expect(draft.questions).toEqual([
      {
        key: expect.any(String),
        text: '部長の十八番は？',
        choices: ['演歌', 'アニソン', '洋楽ロック'],
        correctIndex: 1,
        limitSeconds: '10',
        choiceComments: ['', '', ''],
        commentsOpen: false,
      },
      {
        key: expect.any(String),
        text: 'ポトス太郎は夏を越せた？',
        choices: ['越せた', '枯れた'],
        correctIndex: 0,
        limitSeconds: '5',
        choiceComments: ['', ''],
        commentsOpen: false,
      },
    ]);
  });

  it('選択肢のコメントを読み込み、コメントのある問題だけ欄を開いておく。コメントのない問題は、選択肢と同じ数の空にする', () => {
    const draft = draftOf({
      ...DETAIL,
      questions: [
        { ...DETAIL.questions[0]!, choiceComments: ['', '十八番はアニソン', '洋楽は聴かない'] },
        DETAIL.questions[1]!,
      ],
    });

    expect(draft.questions.map((q) => q.choiceComments)).toEqual([
      ['', '十八番はアニソン', '洋楽は聴かない'],
      ['', ''],
    ]);
    expect(draft.questions.map((q) => q.commentsOpen)).toEqual([true, false]);
  });

  it('問題ごとに別の key を付ける', () => {
    const keys = draftOf(DETAIL).questions.map((q) => q.key);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('emptyDraft', () => {
  it('名前は空で、足したばかりと同じ1問だけを持つ', () => {
    const draft = emptyDraft();

    expect(draft).toEqual({ title: '', questions: [newQuestion(draft.questions[0]!.key)] });
  });

  it('呼ぶたびに、問題の key が新しくなる', () => {
    expect(emptyDraft().questions[0]!.key).not.toBe(emptyDraft().questions[0]!.key);
  });

  it('空のままでは保存できない（名前・問題文・選択肢・正解が要る）', () => {
    const validation = validateDraft(emptyDraft());

    expect(validation.ok).toBe(false);
    expect(validation.ok ? [] : Object.keys(validation.errors)).toEqual(
      expect.arrayContaining([
        'title',
        'questions.0.text',
        'questions.0.choices.0',
        'questions.0.choices.1',
        'questions.0.correctIndex',
      ]),
    );
  });
});

describe('newQuestion', () => {
  it('2択・正解なし・制限時間10秒（F9 の初期値）・コメントの欄は閉じて始まる', () => {
    expect(newQuestion('k1')).toEqual({
      key: 'k1',
      text: '',
      choices: ['', ''],
      correctIndex: null,
      limitSeconds: '10',
      choiceComments: ['', ''],
      commentsOpen: false,
    });
  });
});

describe('editorReducer', () => {
  it('選択肢を足すと、空の選択肢が末尾に入る', () => {
    const next = editorReducer(draftWith(question()), { type: 'addChoice', index: 0 });

    expect(next.questions[0]!.choices).toEqual(['A', 'B', '']);
  });

  it('選択肢を足すと、コメントも空のものが末尾に入り、選択肢とずれない', () => {
    const state = draftWith(question({ choiceComments: ['Aの説明', ''] }));

    const next = editorReducer(state, { type: 'addChoice', index: 0 });

    expect(next.questions[0]!.choiceComments).toEqual(['Aの説明', '', '']);
  });

  it('選択肢を消すと、その選択肢のコメントも消え、残りのコメントは同じ選択肢を指したまま', () => {
    const state = draftWith(question({ choices: ['A', 'B', 'C'], choiceComments: ['Aの説明', 'Bの説明', 'Cの説明'] }));

    const next = editorReducer(state, { type: 'removeChoice', index: 0, choiceIndex: 1 });

    expect(next.questions[0]).toMatchObject({ choices: ['A', 'C'], choiceComments: ['Aの説明', 'Cの説明'] });
  });

  it(`選択肢が${MAX_CHOICES}つあれば、もう足さない（F4）`, () => {
    const state = draftWith(question({ choices: ['A', 'B', 'C', 'D'] }));

    expect(editorReducer(state, { type: 'addChoice', index: 0 })).toBe(state);
  });

  it('選択肢が2つなら、もう消さない（F4）', () => {
    const state = draftWith(question({ choices: ['A', 'B'] }));

    expect(editorReducer(state, { type: 'removeChoice', index: 0, choiceIndex: 1 })).toBe(state);
  });

  it('正解より前の選択肢を消すと、正解の番号も1つ前へずれ、同じ選択肢が正解のまま残る', () => {
    const state = draftWith(question({ choices: ['A', 'B', 'C'], correctIndex: 2 }));

    const next = editorReducer(state, { type: 'removeChoice', index: 0, choiceIndex: 0 });

    expect(next.questions[0]).toMatchObject({ choices: ['B', 'C'], correctIndex: 1 });
  });

  it('正解の選択肢を消すと、正解は選ばれていない状態に戻る', () => {
    const state = draftWith(question({ choices: ['A', 'B', 'C'], correctIndex: 1 }));

    const next = editorReducer(state, { type: 'removeChoice', index: 0, choiceIndex: 1 });

    expect(next.questions[0]).toMatchObject({ choices: ['A', 'C'], correctIndex: null });
  });

  it('問題を足すと、渡した key の新しい問題が末尾に入る', () => {
    const next = editorReducer(draftWith(question({ key: 'a' })), { type: 'addQuestion', key: 'b' });

    expect(next.questions.map((q) => q.key)).toEqual(['a', 'b']);
    expect(next.questions[1]).toEqual(newQuestion('b'));
  });

  it(`問題が${MAX_QUESTIONS}問あれば、もう足さない`, () => {
    const state = draftWith(...Array.from({ length: MAX_QUESTIONS }, (_, i) => question({ key: `q${i}` })));

    expect(editorReducer(state, { type: 'addQuestion', key: 'extra' })).toBe(state);
  });

  it('問題を消す。ただし最後の1問は消さない（問題セットは1問以上）', () => {
    const two = draftWith(question({ key: 'a' }), question({ key: 'b' }));

    const one = editorReducer(two, { type: 'removeQuestion', index: 0 });

    expect(one.questions.map((q) => q.key)).toEqual(['b']);
    expect(editorReducer(one, { type: 'removeQuestion', index: 0 })).toBe(one);
  });

  it.each([
    { index: 1, offset: -1, expected: ['b', 'a', 'c'] },
    { index: 1, offset: 1, expected: ['a', 'c', 'b'] },
  ] as const)('$index 番目を $offset 動かすと $expected の順になる', ({ index, offset, expected }) => {
    const state = draftWith(question({ key: 'a' }), question({ key: 'b' }), question({ key: 'c' }));

    const next = editorReducer(state, { type: 'moveQuestion', index, offset });

    expect(next.questions.map((q) => q.key)).toEqual(expected);
  });

  it.each([
    { index: 0, offset: -1 },
    { index: 2, offset: 1 },
  ] as const)('端の問題（$index 番目）は、外へ $offset 動かさない', ({ index, offset }) => {
    const state = draftWith(question({ key: 'a' }), question({ key: 'b' }), question({ key: 'c' }));

    expect(editorReducer(state, { type: 'moveQuestion', index, offset })).toBe(state);
  });

  it('入力した値を、その問題にだけ入れる', () => {
    let state = draftWith(question({ key: 'a' }), question({ key: 'b' }));

    state = editorReducer(state, { type: 'setTitle', title: '新しい名前' });
    state = editorReducer(state, { type: 'setText', index: 1, text: '変えた問題文' });
    state = editorReducer(state, { type: 'setChoice', index: 1, choiceIndex: 0, text: '変えた選択肢' });
    state = editorReducer(state, { type: 'setCorrect', index: 1, choiceIndex: 1 });
    state = editorReducer(state, { type: 'setLimit', index: 1, limitSeconds: '30' });

    expect(state.title).toBe('新しい名前');
    expect(state.questions[0]).toEqual(question({ key: 'a' }));
    expect(state.questions[1]).toEqual({
      key: 'b',
      text: '変えた問題文',
      choices: ['変えた選択肢', 'B'],
      correctIndex: 1,
      limitSeconds: '30',
      choiceComments: ['', ''],
      commentsOpen: false,
    });
  });

  it('コメントの欄を開き、選んだ選択肢にだけコメントを入れる', () => {
    let state = draftWith(question());

    state = editorReducer(state, { type: 'toggleComments', index: 0 });
    state = editorReducer(state, { type: 'setChoiceComment', index: 0, choiceIndex: 1, text: 'Bの説明' });

    expect(state.questions[0]).toMatchObject({ commentsOpen: true, choiceComments: ['', 'Bの説明'] });
  });

  // 隠したまま保存され、知らないうちに投影に出ることがないよう、閉じたら消す
  it('コメントの欄を閉じると、コメントをすべて消す。選択肢の数は変わらない', () => {
    const state = draftWith(question({ commentsOpen: true, choiceComments: ['Aの説明', 'Bの説明'] }));

    const next = editorReducer(state, { type: 'toggleComments', index: 0 });

    expect(next.questions[0]).toMatchObject({ commentsOpen: false, choices: ['A', 'B'], choiceComments: ['', ''] });
  });
});

describe('hasChoiceComments', () => {
  it.each([
    { comments: ['', ''], expected: false },
    // 空白だけのコメントは送らない（validateDraft が空にする）ので、書いていないのと同じ
    { comments: [' ', '\u3000'], expected: false },
    { comments: ['', 'Bの説明'], expected: true },
  ])('$comments なら $expected', ({ comments, expected }) => {
    expect(hasChoiceComments(question({ choiceComments: comments }))).toBe(expected);
  });
});

describe('correctIndexAfterRemoving', () => {
  it.each([
    // 消したのが正解より後ろなら、正解の番号は変わらない
    { correctIndex: 0, removed: 2, expected: 0 },
    // 正解を消したら、正解は選ばれていない状態に戻る
    { correctIndex: 1, removed: 1, expected: null },
    // まだ正解を選んでいなければ、そのまま
    { correctIndex: null, removed: 0, expected: null },
    // 消したのが正解より前なら、正解の番号が1つ前へずれる
    { correctIndex: 2, removed: 0, expected: 1 },
    // 境目: 正解のすぐ前を消しても、ずれる
    { correctIndex: 2, removed: 1, expected: 1 },
    // 境目: 正解のすぐ後ろを消しても、ずれない
    { correctIndex: 1, removed: 2, expected: 1 },
  ])('正解が $correctIndex で $removed を消すと $expected', ({ correctIndex, removed, expected }) => {
    expect(correctIndexAfterRemoving(correctIndex, removed)).toBe(expected);
  });
});

describe('validateDraft（F4・F9）', () => {
  it('通れば、前後の空白を除き、制限時間をミリ秒にした保存する値を返す', () => {
    const result = validateDraft(
      draftWith(question({ text: '  問題文  ', choices: [' A ', 'B'], correctIndex: 1, limitSeconds: '15' })),
    );

    expect(result).toEqual({
      ok: true,
      input: {
        title: '内輪クイズ',
        questions: [{ text: '問題文', choices: ['A', 'B'], correctIndex: 1, limitMs: 15_000 }],
      },
    });
  });

  it('選択肢のコメントは、前後の空白を除いて送る', () => {
    const result = validateDraft(draftWith(question({ choiceComments: [' Aの説明 ', ''] })));

    expect(result.ok && result.input.questions[0]!.choiceComments).toEqual(['Aの説明', '']);
  });

  it.each([
    { name: '空', choiceComments: ['', ''] },
    { name: '空白だけ', choiceComments: [' ', '\u3000'] },
  ])('コメントが全部$nameなら、choiceComments を送らない', ({ choiceComments }) => {
    const result = validateDraft(draftWith(question({ choiceComments })));

    expect(result.ok).toBe(true);
    expect(result.ok && result.input.questions[0]).not.toHaveProperty('choiceComments');
  });

  it('コメントのあるセットを読み込み、名前だけ変えて保存しても、コメントは残る', () => {
    const detail: QuestionSetDetail = {
      ...DETAIL,
      questions: [{ ...DETAIL.questions[0]!, choiceComments: ['', '十八番はアニソン', ''] }],
    };
    const draft = editorReducer(draftOf(detail), { type: 'setTitle', title: '名前を変えた' });

    const result = validateDraft(draft);

    expect(result.ok && result.input.questions[0]!.choiceComments).toEqual(['', '十八番はアニソン', '']);
  });

  it.each([
    {
      name: '問題セットの名前が空',
      draft: { title: '  ', questions: [question()] },
      key: 'title',
      message: '問題セットの名前を入れてください。',
    },
    {
      name: '問題セットの名前が長い',
      draft: { title: 'あ'.repeat(101), questions: [question()] },
      key: 'title',
      message: '問題セットの名前は100文字までです。',
    },
    {
      name: '問題文が空',
      draft: draftWith(question({ text: '' })),
      key: 'questions.0.text',
      message: '問題文を入れてください。',
    },
    {
      name: '問題文が長い',
      draft: draftWith(question({ text: 'あ'.repeat(1001) })),
      key: 'questions.0.text',
      message: '問題文は1,000文字までです。',
    },
    {
      name: '選択肢が空',
      draft: draftWith(question({ choices: ['A', ' '] })),
      key: 'questions.0.choices.1',
      message: '選択肢を入れてください。',
    },
    {
      name: '選択肢が長い',
      draft: draftWith(question({ choices: ['あ'.repeat(101), 'B'] })),
      key: 'questions.0.choices.0',
      message: '選択肢は100文字までです。',
    },
    {
      name: '正解を選んでいない',
      draft: draftWith(question({ correctIndex: null })),
      key: 'questions.0.correctIndex',
      message: '正解を1つ選んでください。',
    },
    {
      name: '選択肢のコメントが41字',
      draft: draftWith(question({ choiceComments: ['', 'あ'.repeat(41)] })),
      key: 'questions.0.choiceComments.1',
      message: 'コメントは40字までです。',
    },
    {
      name: '選択肢のコメントに改行がある',
      draft: draftWith(question({ choiceComments: ['一行目\n二行目', ''] })),
      key: 'questions.0.choiceComments.0',
      message: 'コメントに改行やタブは入れられません。',
    },
    ...['4', '61', '7.5', ''].map((limitSeconds) => ({
      name: `制限時間が「${limitSeconds}」`,
      draft: draftWith(question({ limitSeconds })),
      key: 'questions.0.limitMs',
      message: '制限時間は5〜60秒の整数で入れてください。',
    })),
  ])('$name なら、その場所に「$message」を出す', ({ draft, key, message }) => {
    const result = validateDraft(draft);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors).toEqual({ [key]: message });
  });

  it('選択肢のコメントは、絵文字を1字と数えて40字まで通る', () => {
    expect(validateDraft(draftWith(question({ choiceComments: ['🎤'.repeat(40), ''] }))).ok).toBe(true);
  });

  it.each(['5', '60'])('制限時間の境目（%s秒）は通る', (limitSeconds) => {
    expect(validateDraft(draftWith(question({ limitSeconds }))).ok).toBe(true);
  });

  it('1つの場所に誤りが2つあっても、出すのは1つ', () => {
    const result = validateDraft(draftWith(question({ limitSeconds: '4.5' })));

    expect(!result.ok && result.errors).toEqual({ 'questions.0.limitMs': '制限時間は5〜60秒の整数で入れてください。' });
  });
});

describe('errorSummaryOf', () => {
  it.each<{ errors: DraftErrors; expected: string | null }>([
    { errors: {}, expected: null },
    { errors: { 'questions.1.correctIndex': 'x' }, expected: '第2問に直すところがあります' },
    {
      errors: { title: 'x', 'questions.4.text': 'x', 'questions.1.correctIndex': 'x', 'questions.1.text': 'x' },
      expected: '問題セットの名前・第2問・第5問に直すところがあります',
    },
  ])('$expected', ({ errors, expected }) => {
    expect(errorSummaryOf(errors)).toBe(expected);
  });
});

describe('firstErrorFocus', () => {
  /** validateDraft の誤りから、フォーカスの行き先を選ぶ */
  function focusOf(draft: QuestionSetDraft) {
    const result = validateDraft(draft);
    return firstErrorFocus(draft, result.ok ? {} : result.errors);
  }

  it('誤りがなければ、どこへも移さない', () => {
    expect(focusOf(draftWith(question()))).toBeNull();
  });

  it('名前の誤りがあれば、問題の誤りより先に名前の欄へ移す', () => {
    expect(focusOf({ title: '', questions: [question({ text: '' })] })).toBe('title');
  });

  it('画面の上にある問題の誤りへ移す', () => {
    const draft = draftWith(
      question({ key: 'a' }),
      question({ key: 'b', limitSeconds: '' }),
      question({ key: 'c', text: '' }),
    );

    expect(focusOf(draft)).toEqual({ key: 'b', field: 'limit' });
  });

  it.each<{ name: string; overrides: Partial<QuestionDraft>; field: unknown }>([
    { name: '問題文', overrides: { text: '', choices: ['A', ''], correctIndex: null }, field: 'text' },
    {
      name: '選択肢（空の欄のうち上のもの）',
      overrides: { choices: ['A', '', ''], correctIndex: null },
      field: { choice: 1 },
    },
    // 選択肢の欄の下にコメントの欄があるので、選択肢ごとに欄・コメントの順に見る
    {
      name: 'コメント（下の選択肢より上にあるもの）',
      overrides: { choices: ['A', 'B', ''], choiceComments: ['', 'あ'.repeat(41), ''], commentsOpen: true },
      field: { comment: 1 },
    },
    {
      name: '選択肢（同じ選択肢のコメントより上）',
      overrides: { choices: ['', 'B'], choiceComments: ['あ'.repeat(41), ''], commentsOpen: true },
      field: { choice: 0 },
    },
    {
      name: 'コメント（正解のまとまりより上）',
      overrides: { correctIndex: null, choiceComments: ['', 'あ'.repeat(41)], commentsOpen: true },
      field: { comment: 1 },
    },
    { name: '正解（最初のラジオ）', overrides: { correctIndex: null, limitSeconds: '' }, field: 'correct' },
    { name: '制限時間', overrides: { limitSeconds: '61' }, field: 'limit' },
  ])('1つの問題の中では、上から $name へ移す', ({ overrides, field }) => {
    expect(focusOf(draftWith(question({ key: 'q', ...overrides })))).toEqual({ key: 'q', field });
  });
});

describe('focusAfter', () => {
  const three = draftWith(question({ key: 'a' }), question({ key: 'b' }), question({ key: 'c' }));

  it('問題を足したら、足した問題の問題文へ移し、続けて書けるようにする', () => {
    expect(focusAfter(three, { type: 'addQuestion', key: 'd' })).toEqual({ key: 'd', field: 'text' });
  });

  it('選択肢を足したら、足した選択肢の欄へ移す', () => {
    expect(focusAfter(three, { type: 'addChoice', index: 1 })).toEqual({ key: 'b', field: { choice: 2 } });
  });

  it('問題を消したら、同じ位置に来た問題の見出しへ移す。最後の問題なら、1つ前の問題の見出しへ移す', () => {
    expect(focusAfter(three, { type: 'removeQuestion', index: 1 })).toEqual({ key: 'c', field: 'heading' });
    expect(focusAfter(three, { type: 'removeQuestion', index: 2 })).toEqual({ key: 'b', field: 'heading' });
  });

  it('選択肢を消したら、同じ位置に来た選択肢の欄へ移す。最後の選択肢なら、1つ前の欄へ移す', () => {
    const draft = draftWith(question({ key: 'q', choices: ['A', 'B', 'C'] }));

    expect(focusAfter(draft, { type: 'removeChoice', index: 0, choiceIndex: 1 })).toEqual({
      key: 'q',
      field: { choice: 1 },
    });
    expect(focusAfter(draft, { type: 'removeChoice', index: 0, choiceIndex: 2 })).toEqual({
      key: 'q',
      field: { choice: 1 },
    });
  });

  it('コメントの欄を開いたら最初のコメントの欄へ、閉じたらボタンへ移す', () => {
    const opened = draftWith(question({ key: 'q', commentsOpen: true }));

    expect(focusAfter(three, { type: 'toggleComments', index: 1 })).toEqual({ key: 'b', field: { comment: 0 } });
    expect(focusAfter(opened, { type: 'toggleComments', index: 0 })).toEqual({ key: 'q', field: 'comments' });
    expect(focusAfter(opened, { type: 'setChoiceComment', index: 0, choiceIndex: 0, text: 'x' })).toBeNull();
  });

  it('並べ替えたら、動いた問題の押したボタンへ移す。端に着いて押せなくなったら、反対のボタンへ移す', () => {
    expect(focusAfter(three, { type: 'moveQuestion', index: 2, offset: -1 })).toEqual({ key: 'c', field: 'moveUp' });
    expect(focusAfter(three, { type: 'moveQuestion', index: 1, offset: -1 })).toEqual({ key: 'b', field: 'moveDown' });
    expect(focusAfter(three, { type: 'moveQuestion', index: 0, offset: 1 })).toEqual({ key: 'a', field: 'moveDown' });
    expect(focusAfter(three, { type: 'moveQuestion', index: 1, offset: 1 })).toEqual({ key: 'b', field: 'moveUp' });
  });

  it('何も変わらない操作（上限・下限・端の外）と、欄に打つ操作では、フォーカスを動かさない', () => {
    const full = draftWith(
      ...Array.from({ length: MAX_QUESTIONS }, (_, i) =>
        question({ key: `q${i}`, choices: Array(MAX_CHOICES).fill('A') }),
      ),
    );
    const one = draftWith(question({ key: 'q' }));

    expect(focusAfter(full, { type: 'addQuestion', key: 'x' })).toBeNull();
    expect(focusAfter(full, { type: 'addChoice', index: 0 })).toBeNull();
    expect(focusAfter(one, { type: 'removeQuestion', index: 0 })).toBeNull();
    expect(focusAfter(one, { type: 'removeChoice', index: 0, choiceIndex: 0 })).toBeNull();
    expect(focusAfter(three, { type: 'moveQuestion', index: 0, offset: -1 })).toBeNull();
    expect(focusAfter(three, { type: 'setText', index: 0, text: 'x' })).toBeNull();
  });
});
