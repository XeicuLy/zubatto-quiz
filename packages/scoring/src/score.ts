import { ANSWER_TIME_ALLOWANCE_MS, defaultScoring, type ScoringConfig } from './config.ts';

/** 経過時間をそろえる単位（0.01秒） */
const ELAPSED_UNIT_MS = 10;

/** 端末で計った経過時間を、0から制限時間のあいだに収め、0.01秒単位に切り捨てる。表示・得点・最速の判定のどれにも、この値を使う */
export const normalizeElapsedMs = (measuredMs: number, limitMs: number): number => {
  const clamped = Math.min(Math.max(measuredMs, 0), limitMs);
  return Math.floor(clamped / ELAPSED_UNIT_MS) * ELAPSED_UNIT_MS;
};

/**
 * 端末が申告した経過時間に、サーバーから見た経過時間で下限を付ける。0 と申告しても、満点と最速にならない。
 * 正規化はしないので、呼ぶ側が normalizeElapsedMs を1回だけ通す
 */
export const flooredElapsedMs = (
  reportedMs: number,
  serverElapsedMs: number,
  allowanceMs: number = ANSWER_TIME_ALLOWANCE_MS,
): number => Math.max(reportedMs, serverElapsedMs - allowanceMs);

/** 経過時間を 0.01秒単位の秒の文字列にする（例: 1010 → "1.01"） */
export const formatSeconds = (elapsedMs: number): string => {
  // 小数の誤差が出ないよう、整数のまま組み立てる
  const centiseconds = Math.floor(elapsedMs / ELAPSED_UNIT_MS);
  const seconds = Math.floor(centiseconds / 100);
  const fraction = String(centiseconds % 100).padStart(2, '0');
  return `${seconds}.${fraction}`;
};

export type AnswerToScore = {
  correct: boolean;
  /** 端末で計った経過時間（ミリ秒）。切り捨て前の値でもよい */
  elapsedMs: number;
  /** 制限時間（ミリ秒）。5秒以上なので0にはならない */
  limitMs: number;
};

/** 1問の得点のうちの、早押しボーナス。scoreAnswer はこれを足すので、結果の画面に出す内訳と得点がずれない */
export const quickBonusPoints = (answer: AnswerToScore, config: ScoringConfig = defaultScoring): number => {
  if (!answer.correct || !config.quickBonus) {
    return 0;
  }
  // 得点と同じ、0.01秒単位に切り捨てた値で比べる
  const elapsedMs = normalizeElapsedMs(answer.elapsedMs, answer.limitMs);
  if (elapsedMs <= config.quickBonus.withinMs) {
    return config.quickBonus.points;
  }
  return 0;
};

/** 1問の得点。不正解と未回答は0点 */
export const scoreAnswer = (answer: AnswerToScore, config: ScoringConfig = defaultScoring): number => {
  if (!answer.correct) return 0;

  const elapsedMs = normalizeElapsedMs(answer.elapsedMs, answer.limitMs);
  // 掛けてから割る。先に割ると小数の誤差で1点ずれる（制限5秒・0.35秒で 465 が 464 になる）
  const speedPoints = Math.floor((config.maxSpeedPoints * (answer.limitMs - elapsedMs)) / answer.limitMs);
  return config.basePoints + speedPoints + quickBonusPoints(answer, config);
};

/** 1問で取れる最大の点。制限時間によらない */
export const maxPointsPerQuestion = (config: ScoringConfig = defaultScoring): number =>
  config.basePoints + config.maxSpeedPoints + (config.quickBonus?.points ?? 0);

/** 回答者画面の「残りの問題で取れる最大の点」 */
export const remainingMaxPoints = (remainingQuestions: number, config: ScoringConfig = defaultScoring): number =>
  remainingQuestions * maxPointsPerQuestion(config);
