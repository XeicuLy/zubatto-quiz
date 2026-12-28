import * as z from 'zod';

/** 選択肢の数 */
export const MIN_CHOICES = 2;
export const MAX_CHOICES = 4;

/** 制限時間。1秒単位で選ぶが、スコアの計算の式にそろえてミリ秒で持つ */
export const MIN_LIMIT_MS = 5_000;
export const MAX_LIMIT_MS = 60_000;
export const DEFAULT_LIMIT_MS = 10_000;

/** 1つの問題セットに入れられる問題の数 */
export const MAX_QUESTIONS = 100;

/** 1人のホストが持てる問題セットの数。D1 の容量（500 MB）を1人で埋められないようにする */
export const MAX_QUESTION_SETS_PER_HOST = 50;

export const questionSetTitleSchema = z.string().trim().min(1).max(100);
export const questionTextSchema = z.string().trim().min(1).max(1_000);
export const choiceTextSchema = z.string().trim().min(1).max(100);

/** 選択肢のコメントの長さの上限。投影の1920 px で1行に収まる長さ */
export const CHOICE_COMMENT_MAX_LENGTH = 40;

/** 選択肢のコメントの長さ。前後の空白を除いて、コードポイントで数える（絵文字も1字）。編集画面の字数の目安にも使う */
export function choiceCommentLength(text: string): number {
  return [...text.trim()].length;
}

/** 選択肢のコメント。空文字は「その選択肢にはコメントなし」 */
// 投影では1行で出すので、改行や制御文字（Cc）、行や段落を区切る文字（Zl・Zp）は拒む。
// 改行を残すと行が増えてはみ出し、残さないと編集画面と見え方が違ってしまう
export const choiceCommentSchema = z
  .string()
  .trim()
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, '改行や制御文字は使えない')
  // .max() は UTF-16 の長さで数えるので、絵文字が2文字分になる。JSON Schema の maxLength（コードポイント）にそろえる
  .refine(
    (text) => choiceCommentLength(text) <= CHOICE_COMMENT_MAX_LENGTH,
    `コメントは${CHOICE_COMMENT_MAX_LENGTH}文字まで`,
  )
  .meta({
    maxLength: CHOICE_COMMENT_MAX_LENGTH,
    description: '前後の空白を除いてから、長さ（コードポイント）と制御文字を確かめる。空文字はコメントなし',
  });

export const limitMsSchema = z.int().min(MIN_LIMIT_MS).max(MAX_LIMIT_MS).multipleOf(1_000);

/** 何問目か（0始まり） */
export const questionIndexSchema = z
  .int()
  .min(0)
  .max(MAX_QUESTIONS - 1);

/** 選択肢の番号（0始まり） */
export const choiceIndexSchema = z
  .int()
  .min(0)
  .max(MAX_CHOICES - 1);

/** 正解を含む問題。回答者の端末へは送らない。端末へ送る形は ws/server-messages.ts の questionShown・answeringStarted */
export const questionSchema = z
  .object({
    /** 問題文。HTML や Markdown としては描画しない */
    text: questionTextSchema,
    choices: z.array(choiceTextSchema).min(MIN_CHOICES).max(MAX_CHOICES),
    correctIndex: choiceIndexSchema,
    limitMs: limitMsSchema.default(DEFAULT_LIMIT_MS),
    /** 選択肢ごとのコメント。choices と同じ並び。正解の手がかりになるので、締切まで DO の外に出さない */
    // choices を { text, comment } の形にすると、受付開始のメッセージや Go 版の約束まで変わるので、別の配列にしている
    choiceComments: z.array(choiceCommentSchema).optional(),
  })
  // 項目をまたぐ条件は JSON Schema に出ない。Go へ置き換えるときは、この条件も書き写す
  .refine((question) => question.correctIndex < question.choices.length, {
    message: '正解の番号が選択肢の数を超えている',
    path: ['correctIndex'],
  })
  .refine(
    (question) => question.choiceComments === undefined || question.choiceComments.length === question.choices.length,
    { message: 'コメントの数が選択肢の数と違う', path: ['choiceComments'] },
  )
  // 書き写し忘れないよう、JSON Schema（openapi.json）の description にも出す
  .meta({
    description:
      'correctIndex は choices の数より小さい。choiceComments があるなら、その数は choices と同じ（どちらも JSON Schema では表せない条件）',
  });
export type Question = z.infer<typeof questionSchema>;

export const questionSetSchema = z.object({
  title: questionSetTitleSchema,
  questions: z.array(questionSchema).min(1).max(MAX_QUESTIONS),
});
export type QuestionSet = z.infer<typeof questionSetSchema>;
