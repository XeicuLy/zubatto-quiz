import { MAX_QUESTION_SETS_PER_HOST, MAX_QUESTIONS, type QuestionSet } from '@zubatto-quiz/protocol';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDb } from '@/db';
import { questions, questionSets, user } from '@/db/schema';

import {
  createQuestionSet,
  deleteQuestionSet,
  getQuestionSet,
  listQuestionSets,
  updateQuestionSet,
} from './repository';

// vitest-plugin はテストごとには D1 を戻さないので、テストの前に空にする（user を消すと問題セットと問題も消える）
const db = createDb(env.DB);

// 2人のホスト。alice が自分のセットを扱い、mallory が alice のセットに手を出そうとする（S1・ADR 0002）
beforeEach(async () => {
  await db.delete(user);
  await db.insert(user).values([
    { id: 'alice', name: 'alice', email: 'alice@example.com' },
    { id: 'mallory', name: 'mallory', email: 'mallory@example.com' },
  ]);
});

const input: QuestionSet = {
  title: '忘年会クイズ',
  questions: [
    { text: '社長の好物は？', choices: ['寿司', '焼肉', 'カレー'], correctIndex: 2, limitMs: 10_000 },
    { text: '会社の創立は何年？', choices: ['1999', '2005'], correctIndex: 0, limitMs: 20_000 },
    { text: '本社のある県は？', choices: ['東京', '大阪', '福岡', '北海道'], correctIndex: 3, limitMs: 5_000 },
  ],
};

/** 上限に当たらない前提でセットを作り、id を返す。上限で作れなかったら、テストを落とす */
async function createOwned(ownerId: string, setInput: QuestionSet = input): Promise<string> {
  const created = await createQuestionSet(db, { ownerId, input: setInput });
  if (!created) {
    throw new Error('上限に当たって作れなかった');
  }
  return created.id;
}

describe('createQuestionSet と getQuestionSet', () => {
  it('作ったセットを、題名と問題（正解を含む）ごと、入れた順番で取り出せる', async () => {
    const id = await createOwned('alice');

    expect(await getQuestionSet(db, { ownerId: 'alice', setId: id })).toMatchObject({ id, ...input });
  });

  it('問題の数が上限（MAX_QUESTIONS）のセットも、作って更新して取り出せる', async () => {
    // D1 は1つの文に渡せる値を100個までにしている。8列の問題を100問入れると800個になるので、文を分けないと失敗する。
    // 列が増えるほど1文に入る問題が減るので、どの列にも値が入るよう、コメントも付ける
    const full: QuestionSet = {
      title: '100問クイズ',
      questions: Array.from({ length: MAX_QUESTIONS }, (_, i) => ({
        text: `第${i + 1}問`,
        choices: ['A', 'B'],
        correctIndex: i % 2,
        limitMs: 10_000,
        choiceComments: [`第${i + 1}問のA`, ''],
      })),
    };
    const id = await createOwned('alice', full);
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: id })).toMatchObject({ id, ...full });

    const reversed = { ...full, questions: [...full.questions].reverse() };
    await updateQuestionSet(db, { ownerId: 'alice', setId: id, input: reversed });
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: id })).toMatchObject({ id, ...reversed });
  });

  it('問題ごとに D1 の id が付く。部屋の DO はこの id を questionId にする（ADR 0002）', async () => {
    const id = await createOwned('alice');

    const set = await getQuestionSet(db, { ownerId: 'alice', setId: id });
    const ids = set?.questions.map((question) => question.id) ?? [];
    expect(ids).toHaveLength(input.questions.length);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(ids.map(() => expect.any(String)));
  });

  it('ないセットの id では undefined', async () => {
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: 'missing' })).toBeUndefined();
  });
});

describe('選択肢のコメント（F20）', () => {
  const question = { text: '社長の好物は？', choices: ['寿司', '焼肉', 'カレー'], correctIndex: 2, limitMs: 10_000 };
  const withComments = (choiceComments?: string[]): QuestionSet => ({
    title: 'コメントつきクイズ',
    questions: [{ ...question, choiceComments }],
  });
  const storedQuestion = async (setInput: QuestionSet) => {
    const id = await createOwned('alice', setInput);
    return (await getQuestionSet(db, { ownerId: 'alice', setId: id }))?.questions[0];
  };

  it('作って取り出すとコメントが往復する。空文字の選択肢もそのまま残る', async () => {
    expect(await storedQuestion(withComments(['', '先週も食べていた', '']))).toMatchObject({
      choiceComments: ['', '先週も食べていた', ''],
    });
  });

  it('更新でもコメントが往復する', async () => {
    const id = await createOwned('alice', withComments());
    await updateQuestionSet(db, { ownerId: 'alice', setId: id, input: withComments(['定番', '', '']) });

    expect((await getQuestionSet(db, { ownerId: 'alice', setId: id }))?.questions[0]).toMatchObject({
      choiceComments: ['定番', '', ''],
    });
  });

  it('省いたときと全部が空文字のときは、D1 に NULL で入れ、欄なしで返す', async () => {
    for (const input of [withComments(), withComments(['', '', ''])]) {
      await db.delete(questionSets);
      const stored = await storedQuestion(input);

      expect(stored).not.toHaveProperty('choiceComments');
      expect(await db.select({ choiceComments: questions.choiceComments }).from(questions)).toEqual([
        { choiceComments: null },
      ]);
    }
  });

  it('列を足す前からある行（列が NULL）は、今までどおりコメントなしで読める', async () => {
    const id = await createOwned('alice');
    // 列のない INSERT は、マイグレーションの前に入っていた行と同じく NULL になる
    await env.DB.prepare(
      `INSERT INTO questions (id, set_id, position, text, choices, correct_index, limit_ms) VALUES ('old', ?, 3, '古い問題', '["A","B"]', 0, 10000)`,
    )
      .bind(id)
      .run();

    const set = await getQuestionSet(db, { ownerId: 'alice', setId: id });
    expect(set?.questions.at(-1)).toEqual({
      id: 'old',
      text: '古い問題',
      choices: ['A', 'B'],
      correctIndex: 0,
      limitMs: 10_000,
    });
  });
});

const edited: QuestionSet = {
  title: '新年会クイズ',
  questions: [{ text: '今年の目標は？', choices: ['健康', '貯金'], correctIndex: 1, limitMs: 30_000 }],
};

describe('listQuestionSets', () => {
  it('自分のセットを、問題の数と一緒に、更新の新しい順に返す', async () => {
    const older = await createOwned('alice');
    const newer = await createOwned('alice', edited);
    // 同じミリ秒に作られても順番が決まるよう、older の更新日時を過去にずらす
    await db
      .update(questionSets)
      .set({ updatedAt: new Date(0) })
      .where(eq(questionSets.id, older));

    expect(await listQuestionSets(db, { ownerId: 'alice' })).toEqual([
      { id: newer, title: '新年会クイズ', questionCount: 1, updatedAt: expect.any(Date) },
      { id: older, title: '忘年会クイズ', questionCount: 3, updatedAt: new Date(0) },
    ]);
  });

  it('セットがなければ空の配列', async () => {
    expect(await listQuestionSets(db, { ownerId: 'alice' })).toEqual([]);
  });
});

describe('updateQuestionSet', () => {
  it('題名と問題を入れ替え、true を返す', async () => {
    const id = await createOwned('alice');

    expect(await updateQuestionSet(db, { ownerId: 'alice', setId: id, input: edited })).toBe(true);
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: id })).toMatchObject({ id, ...edited });
  });

  it('ないセットの id では false', async () => {
    expect(await updateQuestionSet(db, { ownerId: 'alice', setId: 'missing', input: edited })).toBe(false);
  });

  it('問題の書き込みが DB の制約で失敗したら、題名も元のまま残る', async () => {
    const id = await createOwned('alice');
    // protocol の検査をすり抜けた入力。DB の CHECK（正解の番号は選択肢の中）で止まる
    const broken: QuestionSet = {
      title: '壊れたクイズ',
      questions: [{ text: '？', choices: ['A', 'B'], correctIndex: 3, limitMs: 10_000 }],
    };

    await expect(updateQuestionSet(db, { ownerId: 'alice', setId: id, input: broken })).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/CHECK constraint failed/),
    );
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: id })).toMatchObject({ id, ...input });
  });
});

describe('ホストごとの問題セットの数の上限（所見 A6）', () => {
  /** ownerId のセットを count 個、問題なしで直に入れる。D1 の値の上限（1文に100個）に収まるよう、20行ずつに分ける */
  async function fillSets(ownerId: string, count: number) {
    const rows = Array.from({ length: count }, (_, i) => ({ ownerId, title: `埋めるセット${i + 1}` }));
    for (let i = 0; i < rows.length; i += 20) {
      await db.insert(questionSets).values(rows.slice(i, i + 20));
    }
  }
  const countOf = (ownerId: string) => db.$count(questionSets, eq(questionSets.ownerId, ownerId));

  it('上限の1つ手前までは作れる', async () => {
    await fillSets('alice', MAX_QUESTION_SETS_PER_HOST - 1);

    expect(await createQuestionSet(db, { ownerId: 'alice', input })).toEqual({ id: expect.any(String) });
    expect(await countOf('alice')).toBe(MAX_QUESTION_SETS_PER_HOST);
  });

  it('上限まで持つホストには作らず null を返す。問題も残らない', async () => {
    await fillSets('alice', MAX_QUESTION_SETS_PER_HOST);

    expect(await createQuestionSet(db, { ownerId: 'alice', input })).toBeNull();
    expect(await countOf('alice')).toBe(MAX_QUESTION_SETS_PER_HOST);
    expect(await db.select().from(questions)).toEqual([]);
  });

  it('断ったすぐあとに別のタブで1つ消されても、今回は上限で断ったまま null を返す', async () => {
    await fillSets('alice', MAX_QUESTION_SETS_PER_HOST);
    const [other] = await db.select({ id: questionSets.id }).from(questionSets).limit(1);
    // batch が終わった直後に、別の要求が alice のセットを1つ消す。断った理由は、あとから数え直さず batch の中で決める
    const racingDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== 'batch') {
          return Reflect.get(target, property, receiver);
        }
        return async (...args: Parameters<typeof db.batch>) => {
          try {
            return await target.batch(...args);
          } finally {
            await target.delete(questionSets).where(eq(questionSets.id, other!.id));
          }
        };
      },
    });

    expect(await createQuestionSet(racingDb, { ownerId: 'alice', input })).toBeNull();
    expect(await countOf('alice')).toBe(MAX_QUESTION_SETS_PER_HOST - 1);
    expect(await db.select().from(questions)).toEqual([]);
  });

  it('数えるのはホストごと。ほかのホストが上限でも、自分は作れる', async () => {
    await fillSets('mallory', MAX_QUESTION_SETS_PER_HOST);

    expect(await createQuestionSet(db, { ownerId: 'alice', input })).toEqual({ id: expect.any(String) });
  });

  it('上限の1つ手前で同時に5回作っても、1つだけ作れて上限を超えない', async () => {
    // 数えてから INSERT する2つの文に分けると、どれも「まだ1つ空いている」と数えてから入れ、上限を超える
    await fillSets('alice', MAX_QUESTION_SETS_PER_HOST - 1);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => createQuestionSet(db, { ownerId: 'alice', input })),
    );

    expect(results.filter((result) => result !== null)).toHaveLength(1);
    expect(await countOf('alice')).toBe(MAX_QUESTION_SETS_PER_HOST);
  });

  it('上限でないときの書き込みの失敗は、null にせずそのまま投げる', async () => {
    // protocol の検査をすり抜けた入力。DB の CHECK（正解の番号は選択肢の中）で止まる
    const broken: QuestionSet = {
      title: '壊れたクイズ',
      questions: [{ text: '？', choices: ['A', 'B'], correctIndex: 3, limitMs: 10_000 }],
    };

    await expect(createQuestionSet(db, { ownerId: 'alice', input: broken })).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/CHECK constraint failed/),
    );
    expect(await countOf('alice')).toBe(0);
  });
});

describe('deleteQuestionSet', () => {
  it('セットと問題を消し、true を返す', async () => {
    const id = await createOwned('alice');

    expect(await deleteQuestionSet(db, { ownerId: 'alice', setId: id })).toBe(true);
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: id })).toBeUndefined();
    expect(await db.select().from(questions)).toEqual([]);
  });

  it('ないセットの id では false', async () => {
    expect(await deleteQuestionSet(db, { ownerId: 'alice', setId: 'missing' })).toBe(false);
  });
});

describe('他人の問題セット（S1・ADR 0002）', () => {
  let aliceSetId: string;

  beforeEach(async () => {
    aliceSetId = await createOwned('alice');
  });

  it('読めない: 取得は undefined で、一覧にも出ない', async () => {
    expect(await getQuestionSet(db, { ownerId: 'mallory', setId: aliceSetId })).toBeUndefined();
    expect(await listQuestionSets(db, { ownerId: 'mallory' })).toEqual([]);
  });

  it('書けない: 更新は false で、題名も問題も変わらない', async () => {
    expect(await updateQuestionSet(db, { ownerId: 'mallory', setId: aliceSetId, input: edited })).toBe(false);
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: aliceSetId })).toMatchObject({
      id: aliceSetId,
      ...input,
    });
  });

  it('消せない: 削除は false で、セットも問題も残る', async () => {
    expect(await deleteQuestionSet(db, { ownerId: 'mallory', setId: aliceSetId })).toBe(false);
    expect(await getQuestionSet(db, { ownerId: 'alice', setId: aliceSetId })).toMatchObject({
      id: aliceSetId,
      ...input,
    });
  });
});

describe('ownerId の型（ADR 0002）', () => {
  it('どの関数も、ownerId を渡さないと型エラーになる', () => {
    // 呼び出さず、型だけを確かめる。pnpm run tsc はテストのファイルも検査するので、型エラーが出なくなると
    // 「使われていない @ts-expect-error」で CI が落ちる
    const withoutOwner = () => [
      // @ts-expect-error ownerId がない
      listQuestionSets(db, {}),
      // @ts-expect-error ownerId がない
      getQuestionSet(db, { setId: 'x' }),
      // @ts-expect-error ownerId がない
      createQuestionSet(db, { input }),
      // @ts-expect-error ownerId がない
      updateQuestionSet(db, { setId: 'x', input }),
      // @ts-expect-error ownerId がない
      deleteQuestionSet(db, { setId: 'x' }),
    ];

    expect(withoutOwner).toBeTypeOf('function');
  });
});
