import * as z from 'zod';

import {
  choiceIndexSchema,
  choiceTextSchema,
  limitMsSchema,
  MAX_CHOICES,
  MIN_CHOICES,
  questionIndexSchema,
} from '../question-set.ts';
import { questionIdSchema } from './client-messages.ts';

// サーバーから端末へ送るメッセージ。部屋の DO は、必ず encodeServerMessage を通して送る。
// z.object は知らない項目を取り除くので、うっかり正解や順位を入れても端末には届かない

/** 部屋の DO が crypto.randomUUID() で発行する。参加者一覧やランキングで全員に配られる */
export const participantIdSchema = z.uuid();

/** 表示名。join で検査済みのものだけが入る */
const displayNameSchema = z.string();
const countSchema = z.int().min(0);
const pointsSchema = z.int().min(0);
/** 0.01秒単位に切り捨てた経過時間 */
const elapsedMsSchema = z.int().min(0);
/** 順位が上がった幅。下がったときは送らず0にする（順位の見せ方） */
const rankUpSchema = z.int().min(0);

/**
 * 部屋の今の段階。部屋の状態の要約（roomSnapshotSchema）に入れる。
 * - lobby: 待機（参加者一覧）
 * - question: 出題（読み上げ中）
 * - accepting: 受付中
 * - revealed: ① 正解と回答の分布
 * - fastest: ② 最速正解の発表
 * - standings: ③ 途中経過
 * - final: 最終ランキング
 */
export const roomPhaseSchema = z.enum(['lobby', 'question', 'accepting', 'revealed', 'fastest', 'standings', 'final']);
export type RoomPhase = z.infer<typeof roomPhaseSchema>;

/** 部屋の今の状態の要約。joined・resumed・hostReady に入れ、部屋の DO はこれに続けて今の段階のメッセージを送り直す */
export const roomSnapshotSchema = z.object({
  title: z.string(),
  questionCount: z.int().min(1),
  phase: roomPhaseSchema,
  /** lobby のときは null */
  questionIndex: questionIndexSchema.nullable(),
});
export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;

/** 1部屋の回答者の上限。部屋の DO は51人目を room_full で断り、ホストの待機画面は「/ 50 人」と出す */
export const MAX_PARTICIPANTS = 50;

export const participantSummarySchema = z.object({
  participantId: participantIdSchema,
  name: displayNameSchema,
});

// ---- 入室 ----

/** join が通った。秘密は端末が持っているので返さない */
export const joinedSchema = z.object({
  type: z.literal('joined'),
  participantId: participantIdSchema,
  room: roomSnapshotSchema,
});
export type Joined = z.infer<typeof joinedSchema>;

/** resume が通った。名前と得点は部屋の DO の正本から返す */
export const resumedSchema = z.object({
  type: z.literal('resumed'),
  participantId: participantIdSchema,
  name: displayNameSchema,
  score: pointsSchema,
  room: roomSnapshotSchema,
});
export type Resumed = z.infer<typeof resumedSchema>;

/** ホスト用の接続を、部屋の持ち主として受け付けた */
export const hostReadySchema = z.object({
  type: z.literal('hostReady'),
  room: roomSnapshotSchema,
});
export type HostReady = z.infer<typeof hostReadySchema>;

/** 参加者一覧。入室のたびに全員へ送る */
export const participantsSchema = z.object({
  type: z.literal('participants'),
  participants: z.array(participantSummarySchema),
});
export type Participants = z.infer<typeof participantsSchema>;

// ---- 出題から締切まで ----

/** 出題。問題文だけで、選択肢と正解は持たない */
// 選択肢を一緒に送ると、開発者ツールで先に見て、考える時間を稼げてしまう
export const questionShownSchema = z.object({
  type: z.literal('questionShown'),
  questionId: questionIdSchema,
  questionIndex: questionIndexSchema,
  questionCount: z.int().min(1),
  /** 問題文。HTML や Markdown としては描画しない */
  text: z.string(),
  limitMs: limitMsSchema,
});
export type QuestionShown = z.infer<typeof questionShownSchema>;

/** 受付開始。ここで初めて選択肢を送る。正解は持たない */
export const answeringStartedSchema = z.object({
  type: z.literal('answeringStarted'),
  questionId: questionIdSchema,
  choices: z.array(choiceTextSchema).min(MIN_CHOICES).max(MAX_CHOICES),
  limitMs: limitMsSchema,
  /** 締切までの残り。ふだんは limitMs と同じで、つなぎ直して送り直したときだけ短い */
  remainingMs: z.int().min(0),
});
export type AnsweringStarted = z.infer<typeof answeringStartedSchema>;

/** 回答を受け付けた。回答した本人にだけ送る。elapsedMs はサーバーが制限時間に収めて切り捨てた値 */
export const answerAcceptedSchema = z.object({
  type: z.literal('answerAccepted'),
  questionId: questionIdSchema,
  choiceIndex: choiceIndexSchema,
  elapsedMs: elapsedMsSchema,
});
export type AnswerAccepted = z.infer<typeof answerAcceptedSchema>;

/** 回答した人数。受付中に、回答を受け付けるたびと参加者が増えるたびに、ホストへだけ送る。participantCount は抜けた人も含む */
export const answerProgressSchema = z.object({
  type: z.literal('answerProgress'),
  questionId: questionIdSchema,
  answeredCount: countSchema,
  participantCount: countSchema,
});
export type AnswerProgress = z.infer<typeof answerProgressSchema>;

// ---- ① 正解と回答の分布 ----

/** ① ホストへ: 正解と、選択肢ごとの人数 */
export const revealedSchema = z.object({
  type: z.literal('revealed'),
  questionId: questionIdSchema,
  correctIndex: choiceIndexSchema,
  /** choices と同じ並びで、それぞれを選んだ人数 */
  choiceCounts: z.array(countSchema).min(MIN_CHOICES).max(MAX_CHOICES),
  answeredCount: countSchema,
  participantCount: countSchema,
  /** 選択肢のコメント。choices と同じ並びで、空文字はその選択肢にコメントなし。問題にコメントがなければ空の配列 */
  // 正解の手がかりになるので、締切のあとのここでだけ送る。投影にだけ出すので、回答者への myResult には持たせない
  choiceComments: z.array(z.string()).max(MAX_CHOICES).default([]),
});
export type Revealed = z.infer<typeof revealedSchema>;

/** 回答者ごとの自分の位置。順位の数字を持つのは1〜3位だけ。「1つ上の人」は、自分より点の高い人のうち一番点の低い人 */
export const playerPositionSchema = z.discriminatedUnion('kind', [
  /** 1位。2位との差を出す。ほかに回答者がいなければ null */
  z.object({ kind: z.literal('leader'), rankUp: rankUpSchema, leadOverNext: pointsSchema.nullable() }),
  /** 2位・3位。順位と、1つ上の人との差 */
  z.object({ kind: z.literal('podium'), rank: z.literal([2, 3]), rankUp: rankUpSchema, gapToAbove: pointsSchema }),
  /** 4位以下。順位の数字は持たない。「8位まで」と書くと自分の順位が分かるので、差だけを出す */
  z.object({ kind: z.literal('chasing'), rankUp: rankUpSchema, gapToAbove: pointsSchema, gapToTop: pointsSchema }),
  /** 最後の2問。順位にかかわることは何も持たない */
  z.object({ kind: z.literal('hidden') }),
]);
export type PlayerPosition = z.infer<typeof playerPositionSchema>;

/** ① 回答者1人ずつへ: 正解・自分の正誤と得点・自分の位置 */
export const myResultSchema = z.object({
  type: z.literal('myResult'),
  questionId: questionIdSchema,
  correctIndex: choiceIndexSchema,
  /** 時間切れ（未回答）なら null */
  answer: z.object({ choiceIndex: choiceIndexSchema, elapsedMs: elapsedMsSchema }).nullable(),
  correct: z.boolean(),
  /** この問題の得点 */
  points: pointsSchema,
  /** points のうちの早押しボーナス。もらえなかったら0 */
  // あとから足した項目なので、古い API のメッセージを捨てないよう、ないときは0として受け取る。
  // 部屋の DO は結果を MyResult（出力の型）で作るので、入れ忘れは型の誤りになる
  bonusPoints: pointsSchema.default(0),
  totalScore: pointsSchema,
  /** 残りの問題で取れる最大の点（残りの問題数 × 1問の最大の点）。順位にかかわらないので最後の2問でも送る */
  remainingMaxPoints: pointsSchema,
  position: playerPositionSchema,
});
export type MyResult = z.infer<typeof myResultSchema>;

// ---- ② 最速正解の発表 ----

export const fastAnswerSchema = z.object({
  participantId: participantIdSchema,
  name: displayNameSchema,
  elapsedMs: elapsedMsSchema,
});

/** この問題で一番順位を上げた人。上げた幅だけを持ち、順位の数字は持たない */
export const climberSchema = z.object({
  participantId: participantIdSchema,
  name: displayNameSchema,
  rankUp: z.int().min(1),
});

const fastestBaseShape = {
  type: z.literal('fastest'),
  questionId: questionIdSchema,
  correctIndex: choiceIndexSchema,
  /** 速い順に3人まで。正解者がいなければ空 */
  fastest: z.array(fastAnswerSchema).max(3),
  correctCount: countSchema,
  answeredCount: countSchema,
};

/** ② 全員へ: 最速の3人と秒数・正解した人数・その問題で一番順位を上げた人 */
export const fastestRevealedSchema = z.discriminatedUnion('ranksHidden', [
  z.object({
    ...fastestBaseShape,
    ranksHidden: z.literal(false),
    /** 第1問（順位の変化がない）と、誰も順位を上げなかったときは null */
    biggestClimber: climberSchema.nullable(),
  }),
  /** 最後の2問。一番順位を上げた人を持たない */
  z.object({ ...fastestBaseShape, ranksHidden: z.literal(true) }),
]);
export type FastestRevealed = z.infer<typeof fastestRevealedSchema>;

// ---- ③ 途中経過と最終ランキング ----

/** 同点は同じ順位（1位・2位・2位・4位）で、同じ順位の人は入室した順に並べる */
const rankedEntrySchema = z.object({
  participantId: participantIdSchema,
  name: displayNameSchema,
  rank: z.int().min(1),
  totalScore: pointsSchema,
});

/** 途中経過の1行の、前の問題の締切からの順位の変化。どの印を出すかはサーバーが決める。下がった幅は持たない */
export const rankChangeSchema = z.discriminatedUnion('kind', [
  /** 上がった。上げた幅 */
  z.object({ kind: z.literal('up'), by: z.int().min(1) }),
  z.object({ kind: z.literal('same') }),
  z.object({ kind: z.literal('down') }),
  /** 前のランキングにいない（途中で入った人） */
  z.object({ kind: z.literal('new') }),
]);
export type RankChange = z.infer<typeof rankChangeSchema>;

/** ③ 全員へ: 上位10人の途中経過。最後の2問では送らない */
export const standingsSchema = z.object({
  type: z.literal('standings'),
  questionId: questionIdSchema,
  questionIndex: questionIndexSchema,
  participantCount: countSchema,
  entries: z
    .array(
      rankedEntrySchema.extend({
        points: pointsSchema,
        /** 何も出さないときは null（第1問は前のランキングがないので全員） */
        // あとから足した項目なので、古い API のメッセージを捨てないよう、ないときは null として受け取る
        rankChange: rankChangeSchema.nullable().default(null),
      }),
    )
    .max(10),
});
export type Standings = z.infer<typeof standingsSchema>;

/** 全員へ: 最終ランキング（全員の順位） */
export const finalRankingSchema = z.object({
  type: z.literal('finalRanking'),
  questionCount: z.int().min(1),
  entries: z.array(rankedEntrySchema),
});
export type FinalRanking = z.infer<typeof finalRankingSchema>;

// ---- エラー ----

/**
 * - invalid_message: JSON として読めない、または仕様に合わない
 * - not_verified: 未確認の接続から、join・resume 以外を送った
 * - not_host: ホスト用でない接続から、進行操作を送った
 * - invalid_state: 今の状態ではできない進行操作（questionIndex が合わないなど）
 * - not_accepting: 受付中でない問題への回答
 * - already_answered: 同じ問題への2回目の回答
 * - invalid_choice: その問題の選択肢の数を超える choiceIndex
 */
export const errorCodeSchema = z.enum([
  'invalid_message',
  'not_verified',
  'not_host',
  'invalid_state',
  'not_accepting',
  'already_answered',
  'invalid_choice',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** 接続は閉じずに、送った本人へ返すエラー。閉じるときは CLOSE_CODES を使う */
export const errorMessageSchema = z.object({
  type: z.literal('error'),
  code: errorCodeSchema,
});
export type ErrorMessage = z.infer<typeof errorMessageSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  joinedSchema,
  resumedSchema,
  hostReadySchema,
  participantsSchema,
  questionShownSchema,
  answeringStartedSchema,
  answerAcceptedSchema,
  answerProgressSchema,
  revealedSchema,
  myResultSchema,
  fastestRevealedSchema,
  standingsSchema,
  finalRankingSchema,
  errorMessageSchema,
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

/** 送る前に検査して、仕様にない項目を落としてから JSON にする。仕様に合わなければ例外にする（部屋の DO の誤り） */
export function encodeServerMessage(message: z.input<typeof serverMessageSchema>): string {
  return JSON.stringify(serverMessageSchema.parse(message));
}
