import * as z from 'zod';

/** 選択肢の数（F4: 2〜4択） */
export const MIN_CHOICES = 2;
export const MAX_CHOICES = 4;

/** 制限時間（F9: 5〜60秒の1秒単位、初期値10秒）。スコアの計算の式にそろえてミリ秒で持つ */
export const MIN_LIMIT_MS = 5_000;
export const MAX_LIMIT_MS = 60_000;
export const DEFAULT_LIMIT_MS = 10_000;

/** 1つの問題セットに入れられる問題の数 */
export const MAX_QUESTIONS = 100;

/**
 * 1人のホストが持てる問題セットの数。D1 の容量（500 MB）を1人で埋められないようにする（所見 A6）。
 * API はこれを超える作成を 409 limit_reached で断り、画面は断られたときの文にこの数を出す
 */
export const MAX_QUESTION_SETS_PER_HOST = 50;

export const questionSetTitleSchema = z.string().trim().min(1).max(100);
export const questionTextSchema = z.string().trim().min(1).max(1_000);
export const choiceTextSchema = z.string().trim().min(1).max(100);

/** 選択肢のコメントの長さの上限（F20）。投影の1920 px で1行に収まる長さ */
export const CHOICE_COMMENT_MAX_LENGTH = 40;

/**
 * 選択肢のコメントの長さ。前後の空白を除いてから、コードポイントで数える（絵文字も1字）。
 * スキーマと、編集画面の字数の目安（「12/40」）が同じ数え方をするよう、ここだけに置く
 */
export function choiceCommentLength(text: string): number {
  return [...text.trim()].length;
}

/**
 * 選択肢のコメント（F20）。空文字は「その選択肢にはコメントなし」。
 * 投影では1行で出すので、改行やタブなどの制御文字（Cc）と、行や段落を区切る文字（Zl の U+2028、Zp の U+2029）は拒む。
 * 改行を残すと行が増えてはみ出し、残さないと編集画面と見え方が違ってしまう
 */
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

/**
 * 正解を含む問題。管理画面・HTTP API・D1・部屋の DO の中だけで使い、回答者の端末へは送らない（S2・ADR 0002）。
 * 回答者へ送る形は ws/server-messages.ts の questionShown・answeringStarted で、正解を持たない。
 */
export const questionSchema = z
  .object({
    /** Markdown（F5）。描画するときに生の HTML を許さない（ADR 0004） */
    text: questionTextSchema,
    choices: z.array(choiceTextSchema).min(MIN_CHOICES).max(MAX_CHOICES),
    correctIndex: choiceIndexSchema,
    limitMs: limitMsSchema.default(DEFAULT_LIMIT_MS),
    /**
     * 選択肢ごとのコメント（F20）。choices と同じ並びで、添字が同じ選択肢を指す。正解を含む問題と同じく、締切まで DO の外に出さない（S2）。
     * 選択肢を { text, comment } の形にしないのは、受付開始のメッセージ・D1 の CHECK・Go 版の契約を変えずに足すため
     */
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
