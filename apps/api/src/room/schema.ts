import {
  MAX_CHOICES,
  MAX_LIMIT_MS,
  MAX_QUESTIONS,
  MIN_CHOICES,
  MIN_LIMIT_MS,
  roomPhaseSchema,
} from '@zubatto-quiz/protocol';

// 部屋の DO の SQLite の表。部屋の状態・回答・得点の正本になる。時刻はどれも Unix のミリ秒。
// drizzle を使わず SQL をそのまま流すのは、sql.exec が同期で動くため。join の確認と挿入を await なしで行える。
// 読み書きする SQL には値を ? で渡し、文字列に埋め込まない。入力がそのまま SQL として動いてしまうため
//
// 一度デプロイした版の SQL は書き換えず、変えるときは ROOM_MIGRATIONS の末尾に新しい版を足す（直してよいのはコメントだけ）。
// デプロイの前に作った部屋も、次に起きたときに新しい版を当てる

// CHECK の中では ? の引数を使えないので、protocol の値を SQL の文字としてそのまま埋める
const phases = roomPhaseSchema.options.map((phase) => `'${phase}'`).join(', ');

const v1 = `
-- 部屋。1つの DO に1部屋なので、行は id = 1 の1つだけ
CREATE TABLE room (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- 部屋を作ったホストの Better Auth の user.id。ホスト用の接続はこれと比べる
  owner_id TEXT NOT NULL,
  -- 問題セットのタイトル。作成のときに D1 からコピーする
  title TEXT NOT NULL,
  -- 進行の段階（protocol の roomPhaseSchema）
  phase TEXT NOT NULL CHECK (phase IN (${phases})),
  -- 今の問題（questions.position）。lobby のときは NULL
  current_position INTEGER,
  created_at INTEGER NOT NULL,
  -- 部屋を終えた時刻。終わっていなければ NULL。resume は終わった部屋では通さない
  ended_at INTEGER
) STRICT;

-- D1 からコピーした問題。正解を含むので、締切まで DO の外へ出さない
CREATE TABLE questions (
  -- D1 の questions.id をそのまま使う。メッセージの questionId になる
  id TEXT PRIMARY KEY,
  -- 何問目か（0始まり）
  position INTEGER NOT NULL UNIQUE CHECK (position BETWEEN 0 AND ${MAX_QUESTIONS - 1}),
  -- 問題文
  text TEXT NOT NULL,
  -- 選択肢の文字列の JSON の配列。D1 の CHECK を通ったものだけが来るので、数だけを確かめる
  choices TEXT NOT NULL CHECK (json_array_length(choices) BETWEEN ${MIN_CHOICES} AND ${MAX_CHOICES}),
  correct_index INTEGER NOT NULL CHECK (correct_index >= 0 AND correct_index < json_array_length(choices)),
  limit_ms INTEGER NOT NULL CHECK (limit_ms BETWEEN ${MIN_LIMIT_MS} AND ${MAX_LIMIT_MS}),
  -- 締切の集計を終えて得点を確定した時刻。まだなら NULL。
  -- alarm が2回動いても、確定した問題は集計し直さない
  closed_at INTEGER
) STRICT;

-- 回答者。書き込みの枠を使いすぎないよう、入室1回につき1行だけ書く。得点の合計は question_scores から求めるので、ここには持たない
CREATE TABLE participants (
  -- 入室した順。rowid の別名なので、挿入するだけで決まる。同じ順位の人を並べるときに使う（scoring の joinOrder）
  join_order INTEGER PRIMARY KEY,
  -- crypto.randomUUID()。attachment とメッセージで使う
  participant_id TEXT NOT NULL UNIQUE,
  -- 表示名。ランキングや参加者一覧に出す
  name TEXT NOT NULL,
  -- NFKC で正規化して前後の空白を除いた名前。かぶりをこの一意制約で止める
  normalized_name TEXT NOT NULL UNIQUE,
  -- 秘密の SHA-256。秘密そのものは持たない
  token_hash BLOB NOT NULL CHECK (length(token_hash) = 32),
  -- resume は入室から6時間までしか通さない
  joined_at INTEGER NOT NULL
) STRICT;

-- 回答。1人1問1回を UNIQUE で止める。受付中かの確認と同じトランザクションで書く
CREATE TABLE answers (
  question_id TEXT NOT NULL REFERENCES questions (id),
  -- attachment の participantId。メッセージの中の値は使わない
  participant_id TEXT NOT NULL REFERENCES participants (participant_id),
  choice_index INTEGER NOT NULL CHECK (choice_index BETWEEN 0 AND ${MAX_CHOICES - 1}),
  -- normalizeElapsedMs で制限時間に収め、0.01秒単位に切り捨てた経過時間
  elapsed_ms INTEGER NOT NULL CHECK (elapsed_ms BETWEEN 0 AND ${MAX_LIMIT_MS}),
  -- DO が受け取った時刻
  received_at INTEGER NOT NULL,
  UNIQUE (question_id, participant_id)
) STRICT;

-- 締切で確定した問題ごとの得点。回答した人の行だけを書き、回答しなかった人は0点として扱う。
-- 点は packages/scoring で計算した値をそのまま入れ、DO では計算しない
CREATE TABLE question_scores (
  question_id TEXT NOT NULL REFERENCES questions (id),
  participant_id TEXT NOT NULL REFERENCES participants (participant_id),
  points INTEGER NOT NULL CHECK (points >= 0),
  PRIMARY KEY (question_id, participant_id)
) STRICT, WITHOUT ROWID;
`;

const v2 = `
-- 回答の受付の締切の時刻。受付を始めたときに「今 + 制限時間」を入れ、受付中でなくなったら NULL に戻す。
-- alarm の時刻はここから計算し直すので、休止や再起動のあとも締切が消えない
ALTER TABLE room ADD COLUMN deadline_at INTEGER;
`;

const v3 = `
-- points のうちの早押しボーナス。締切のときに points と一緒に書き、結果を配るときは読むだけにする。
-- v2 までに締め切った問題の行は、ボーナスなしの0になる
ALTER TABLE question_scores ADD COLUMN bonus_points INTEGER NOT NULL DEFAULT 0 CHECK (bonus_points BETWEEN 0 AND points);
`;

const v4 = `
-- 選択肢ごとのコメントの文字列の JSON の配列。choices と同じ並びで、コメントのない問題は NULL。
-- 正解の手がかりになるので、correct_index と同じく締切まで DO の外へ出さない。v3 までに作った部屋の行も NULL（コメントなし）
ALTER TABLE questions ADD COLUMN choice_comments TEXT;
`;

/** 版ごとの SQL。配列の位置 + 1 が版の番号になる */
export const ROOM_MIGRATIONS: readonly string[] = [v1, v2, v3, v4];

/** 最新の版 */
export const ROOM_SCHEMA_VERSION = ROOM_MIGRATIONS.length;
