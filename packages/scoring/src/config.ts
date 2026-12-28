/** 早押しボーナス。経過時間が withinMs 以内（ちょうども含む）で正解したら points を足す */
export type QuickBonus = {
  withinMs: number;
  points: number;
};

/** 配点の設定値（要件定義書「スコアの計算」の「設定値」）。配点を変えるときは、ここだけを変える */
export type ScoringConfig = {
  /** 正解したときの基本点 */
  basePoints: number;
  /** 速さによる点の上限。経過時間が0秒のときの点 */
  maxSpeedPoints: number;
  /** 早押しボーナス。入れなければ、ボーナスはいつも0点 */
  quickBonus?: QuickBonus;
};

export const defaultScoring: ScoringConfig = {
  basePoints: 500,
  maxSpeedPoints: 500,
  quickBonus: { withinMs: 1000, points: 200 },
};

/** 回答時間の下限（flooredElapsedMs）で、サーバーから見た経過時間から引く通信の余裕（ミリ秒） */
// 端末の時計は、選択肢を描いてから動き始める。だから正直な申告も、サーバーから見た経過時間より「配信 + 描画 + 回答の送信」のぶん小さい。
// 余裕はこの差を吸う。リハーサルで測った配信は最大 82 ms だったので、1秒あれば、会場の Wi-Fi が大きく遅れても正直な人の時間は変わらない。
// 差が1秒を超えた回答は、正直でも、記録される時間が長くなることがある。サーバーには、正直な遅れとごまかしを見分ける手がかりが無い。
// 大きくすると、ごまかした端末が縮められる時間も増え、早押しボーナスを取りやすくなる
export const ANSWER_TIME_ALLOWANCE_MS = 1_000;
