import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useReducer, useRef } from 'react';
import { flushSync } from 'react-dom';
import { describe, expect, it } from 'vitest';

import {
  editorReducer,
  focusAfter,
  type DraftErrors,
  type EditorAction,
  type QuestionDraft,
} from './question-set-draft';
import { QuestionEditor, type QuestionEditorHandle } from './QuestionEditor';

interface HarnessProps {
  question: QuestionDraft;
  index?: number;
  count?: number;
  errors?: DraftErrors;
}

/**
 * 1問だけの下書きを reducer で持ち、入力が下書きに入って画面に戻ることまで確かめる。
 * フォーカスも QuestionSetEditor と同じく、描いてから focusAfter の行き先へ移す
 */
function Harness({ question, index = 0, count = 1, errors = {} }: HarnessProps) {
  const [draft, dispatch] = useReducer(editorReducer, { title: 'クイズ', questions: [question] });
  const handle = useRef<QuestionEditorHandle>(null);
  function edit(action: EditorAction) {
    // Harness は1問だけを持つので、index を0に置き換えて reducer と focusAfter に渡す
    const own = { ...action, index: 0 };
    const target = focusAfter(draft, own);
    flushSync(() => dispatch(own));
    if (target !== null && target !== 'title') {
      handle.current?.focus(target.field);
    }
  }
  return (
    <ol>
      <QuestionEditor
        ref={handle}
        question={draft.questions[0]!}
        index={index}
        count={count}
        errors={errors}
        dispatch={edit}
      />
    </ol>
  );
}

function question(overrides: Partial<QuestionDraft> = {}): QuestionDraft {
  const choices = overrides.choices ?? ['', ''];
  return {
    key: 'q',
    text: '',
    choices,
    correctIndex: null,
    limitSeconds: '10',
    choiceComments: choices.map(() => ''),
    commentsOpen: false,
    ...overrides,
  };
}

describe('1問の編集（F4・F9）', () => {
  it('問題文・選択肢・正解・制限時間を入力できる', () => {
    render(<Harness question={question()} />);

    fireEvent.change(screen.getByLabelText('問題文'), { target: { value: '部長の十八番は？' } });
    fireEvent.change(screen.getByLabelText('選択肢1'), { target: { value: '演歌' } });
    fireEvent.change(screen.getByLabelText('選択肢2'), { target: { value: 'アニソン' } });
    fireEvent.click(screen.getByRole('radio', { name: '選択肢2を正解にする' }));
    fireEvent.change(screen.getByLabelText('制限時間'), { target: { value: '30' } });

    expect(screen.getByLabelText('問題文')).toHaveValue('部長の十八番は？');
    expect(screen.getByLabelText('選択肢1')).toHaveValue('演歌');
    expect(screen.getByLabelText('選択肢2')).toHaveValue('アニソン');
    expect(screen.getByRole('radio', { name: '選択肢2を正解にする' })).toBeChecked();
    expect(screen.getByLabelText('制限時間')).toHaveValue(30);
  });

  it('制限時間は、初めは10秒（F9）', () => {
    render(<Harness question={question()} />);

    expect(screen.getByLabelText('制限時間')).toHaveValue(10);
  });

  it('選択肢は4つまで追加でき、4つになると追加のボタンが消える', () => {
    render(<Harness question={question()} />);

    fireEvent.click(screen.getByRole('button', { name: '選択肢を追加' }));
    fireEvent.click(screen.getByRole('button', { name: '選択肢を追加' }));

    expect(screen.getByLabelText('選択肢4')).toHaveValue('');
    expect(screen.queryByRole('button', { name: '選択肢を追加' })).not.toBeInTheDocument();
    expect(screen.getByText('選択肢は4つまでです')).toBeInTheDocument();
  });

  it('選択肢が2つのときは、消すボタンを押せない', () => {
    render(<Harness question={question({ choices: ['A', 'B'] })} />);

    expect(screen.getByRole('button', { name: '選択肢1を消す' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '選択肢2を消す' })).toBeDisabled();
  });

  it('正解より前の選択肢を消しても、同じ選択肢が正解のまま残る', () => {
    render(<Harness question={question({ choices: ['A', 'B', 'C'], correctIndex: 2 })} />);

    fireEvent.click(screen.getByRole('button', { name: '選択肢1を消す' }));

    expect(screen.getByLabelText('選択肢2')).toHaveValue('C');
    expect(screen.getByRole('radio', { name: '選択肢2を正解にする' })).toBeChecked();
  });

  it('正解の選択肢を消すと、正解はどれも選ばれていない状態に戻る', () => {
    render(<Harness question={question({ choices: ['A', 'B', 'C'], correctIndex: 1 })} />);

    fireEvent.click(screen.getByRole('button', { name: '選択肢2を消す' }));

    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
  });

  it('誤りを、その入力欄のそばに出す', () => {
    render(
      <Harness
        question={question()}
        index={1}
        count={2}
        errors={{
          'questions.1.text': '問題文を入れてください。',
          'questions.1.choices.0': '選択肢を入れてください。',
          'questions.1.correctIndex': '正解を1つ選んでください。',
          'questions.1.limitMs': '制限時間は5〜60秒の整数で入れてください。',
        }}
      />,
    );

    expect(screen.getByLabelText('問題文')).toHaveAccessibleDescription('問題文を入れてください。');
    expect(screen.getByLabelText('選択肢1')).toHaveAccessibleDescription('選択肢を入れてください。');
    expect(screen.getByLabelText('選択肢2')).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('group', { name: /選択肢と正解/ })).toHaveAccessibleDescription(
      '正解を1つ選んでください。',
    );
    expect(screen.getByLabelText('制限時間')).toHaveAccessibleDescription('制限時間は5〜60秒の整数で入れてください。');
  });

  // 問題文と制限時間は Field で出す。誤りが出たら、帯の「直すところがあります」とは別に、その場で知らせる
  it('問題文と制限時間の誤りは、出たときに読み上げる', () => {
    render(
      <Harness
        question={question()}
        errors={{
          'questions.0.text': '問題文を入れてください。',
          'questions.0.limitMs': '制限時間は5〜60秒の整数で入れてください。',
        }}
      />,
    );

    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      '問題文を入れてください。',
      '制限時間は5〜60秒の整数で入れてください。',
    ]);
  });

  it('誤りがなければ、制限時間の欄は受付を始めてからの時間だと説明する', () => {
    render(<Harness question={question()} />);

    expect(screen.getByLabelText('制限時間')).toHaveAccessibleDescription('受付を始めてからの時間');
  });

  it('ほかの問題の誤りは出さない', () => {
    render(
      <Harness question={question()} index={0} count={2} errors={{ 'questions.1.text': '問題文を入れてください。' }} />,
    );

    expect(screen.queryByText('問題文を入れてください。')).not.toBeInTheDocument();
    expect(screen.getByLabelText('問題文')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it.each([
    { index: 0, count: 3, up: false, down: true, remove: true },
    { index: 1, count: 3, up: true, down: true, remove: true },
    { index: 2, count: 3, up: true, down: false, remove: true },
    // 問題セットは1問以上ないと保存できないので、最後の1問は消せない
    { index: 0, count: 1, up: false, down: false, remove: false },
  ])('$count 問のうち $index 番目: 上へ $up・下へ $down・消す $remove', ({ index, count, up, down, remove }) => {
    render(<Harness question={question()} index={index} count={count} />);
    const card = screen.getByRole('listitem', { name: `第${index + 1}問` });

    expect(within(card).getByRole('button', { name: `第${index + 1}問を上へ` })).toHaveProperty('disabled', !up);
    expect(within(card).getByRole('button', { name: `第${index + 1}問を下へ` })).toHaveProperty('disabled', !down);
    expect(within(card).getByRole('button', { name: 'この問題を消す' })).toHaveProperty('disabled', !remove);
  });
});

describe('選択肢のコメント（F20）', () => {
  it('ふだんは閉じていて、ボタンでその問題の全選択肢のコメントの欄を開き、最初の欄へフォーカスを移す', () => {
    render(<Harness question={question({ choices: ['A', 'B', 'C'] })} />);

    expect(screen.queryByLabelText('選択肢1のコメント')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '選択肢にコメントを書く' }));

    expect(screen.getByLabelText('選択肢1のコメント')).toHaveFocus();
    expect(screen.getByLabelText('選択肢3のコメント')).toHaveAttribute('placeholder', 'コメント（40字まで）');
    expect(screen.queryByRole('button', { name: '選択肢にコメントを書く' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'コメントをすべて消す' })).toBeInTheDocument();
  });

  it('コメントがあれば、初めから欄が開いている', () => {
    render(<Harness question={question({ choiceComments: ['', 'Bの説明'], commentsOpen: true })} />);

    expect(screen.getByLabelText('選択肢2のコメント')).toHaveValue('Bの説明');
  });

  it('字数の目安は、前後の空白を除き、絵文字を1字と数えて、欄の説明につなぐ', () => {
    render(<Harness question={question({ commentsOpen: true })} />);

    fireEvent.change(screen.getByLabelText('選択肢1のコメント'), { target: { value: ' 🎤盛り上がった🎤 ' } });

    // 8字。UTF-16 で数えると10、前後の空白を残すと10になる

    expect(screen.getByLabelText('選択肢1のコメント')).toHaveAccessibleDescription('8/40');
    expect(screen.getByLabelText('選択肢2のコメント')).toHaveAccessibleDescription('0/40');
  });

  it('選択肢を足しても消しても、コメントは同じ選択肢についたまま', () => {
    render(
      <Harness
        question={question({ choices: ['A', 'B', 'C'], choiceComments: ['a', 'b', 'c'], commentsOpen: true })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '選択肢1を消す' }));
    fireEvent.click(screen.getByRole('button', { name: '選択肢を追加' }));

    expect(screen.getByLabelText('選択肢1のコメント')).toHaveValue('b');
    expect(screen.getByLabelText('選択肢2のコメント')).toHaveValue('c');
    expect(screen.getByLabelText('選択肢3のコメント')).toHaveValue('');
  });

  it('コメントの誤りを、その欄のそばに出し、字数の目安と並べて説明につなぐ', () => {
    render(
      <Harness
        question={question({ choiceComments: ['', 'あ'.repeat(41)], commentsOpen: true })}
        errors={{ 'questions.0.choiceComments.1': 'コメントは40字までです。' }}
      />,
    );

    expect(screen.getByLabelText('選択肢2のコメント')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('選択肢2のコメント')).toHaveAccessibleDescription('コメントは40字までです。 41/40');
    expect(screen.getByLabelText('選択肢1のコメント')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('全部空なら、確かめずに閉じて、ボタンへフォーカスを移す', () => {
    render(<Harness question={question({ commentsOpen: true })} />);

    fireEvent.click(screen.getByRole('button', { name: 'コメントをすべて消す' }));

    expect(screen.queryByLabelText('選択肢1のコメント')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '選択肢にコメントを書く' })).toHaveFocus();
  });

  it('中身があれば、閉じる前に確かめる。「残す」ならコメントが残り、ボタンへフォーカスを戻す', () => {
    render(
      <Harness question={question({ choiceComments: ['', 'Bの説明'], commentsOpen: true })} index={2} count={3} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'コメントをすべて消す' }));
    const dialog = screen.getByRole('alertdialog', { name: '選択肢のコメントを消しますか？' });

    expect(dialog).toHaveAccessibleDescription('第3問の選択肢に書いたコメントは、すべて消えます。');
    expect(within(dialog).getByRole('button', { name: '残す' })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole('button', { name: '残す' }));

    expect(screen.getByLabelText('選択肢2のコメント')).toHaveValue('Bの説明');
    expect(screen.getByRole('button', { name: 'コメントをすべて消す' })).toHaveFocus();
  });

  it('確かめて「コメントを消す」なら、コメントを消して閉じ、ボタンへフォーカスを移す', () => {
    render(<Harness question={question({ choiceComments: ['', 'Bの説明'], commentsOpen: true })} />);

    fireEvent.click(screen.getByRole('button', { name: 'コメントをすべて消す' }));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'コメントを消す' }));
    });

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('選択肢2のコメント')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '選択肢にコメントを書く' })).toHaveFocus();

    // 開き直しても、前のコメントは戻らない
    fireEvent.click(screen.getByRole('button', { name: '選択肢にコメントを書く' }));
    expect(screen.getByLabelText('選択肢2のコメント')).toHaveValue('');
  });
});
