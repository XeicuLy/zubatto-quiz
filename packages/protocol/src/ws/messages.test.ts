import { describe, expect, expectTypeOf, it } from 'vitest';
import { ZodError } from 'zod';

import {
  type ClientMessage,
  clientMessageSchema,
  decodeClientMessage,
  isHostCommand,
  isTextFrameWithinLimit,
  MAX_CLIENT_MESSAGE_LENGTH,
  NAME_MAX_COMBINING_MARKS,
  NAME_MAX_LENGTH,
} from './client-messages.ts';
import { CLOSE_CODES } from './close-codes.ts';
import {
  type AnsweringStarted,
  type FastestRevealed,
  type FinalRanking,
  type MyResult,
  type PlayerPosition,
  type QuestionShown,
  type RankChange,
  encodeServerMessage,
  type ServerMessage,
  serverMessageSchema,
  standingsSchema,
} from './server-messages.ts';

/** 端末と同じく、32バイトの乱数を base64url（= なし）にする */
function makeToken(bytes = 32): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64url');
}

describe('clientMessageSchema: 入室（ADR 0004）', () => {
  it('join { name, token } を受け付ける', () => {
    const token = makeToken();
    expect(clientMessageSchema.parse({ type: 'join', name: 'たろう', token })).toEqual({
      type: 'join',
      name: 'たろう',
      token,
    });
  });

  it('resume { token } を受け付ける', () => {
    const token = makeToken();
    expect(clientMessageSchema.parse({ type: 'resume', token })).toEqual({ type: 'resume', token });
  });

  it('名前の前後の空白を除く', () => {
    expect(clientMessageSchema.parse({ type: 'join', name: '  たろう　', token: makeToken() })).toMatchObject({
      name: 'たろう',
    });
  });
});

describe('clientMessageSchema: 不正な入力を拒む（S4・ADR 0004）', () => {
  it('長すぎる名前を拒む', () => {
    const token = makeToken();
    expect(clientMessageSchema.safeParse({ type: 'join', name: 'あ'.repeat(NAME_MAX_LENGTH), token }).success).toBe(
      true,
    );
    expect(clientMessageSchema.safeParse({ type: 'join', name: 'あ'.repeat(NAME_MAX_LENGTH + 1), token }).success).toBe(
      false,
    );
  });

  it('名前の長さはコードポイントで数える（JSON Schema の maxLength と同じ数え方）', () => {
    // 🍣 は UTF-16 では2つ分だが、1文字として数える
    expect(
      clientMessageSchema.safeParse({ type: 'join', name: '🍣'.repeat(NAME_MAX_LENGTH), token: makeToken() }).success,
    ).toBe(true);
  });

  it('空の名前と、制御文字を含む名前を拒む', () => {
    const token = makeToken();
    expect(clientMessageSchema.safeParse({ type: 'join', name: '　 ', token }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: 'join', name: 'たろう\nはなこ', token }).success).toBe(false);
  });

  it('行や段落を区切る文字（U+2028、U+2029）を含む名前を拒む（改行と同じく、ランキングの1行の表示を崩す）', () => {
    const token = makeToken();
    expect(clientMessageSchema.safeParse({ type: 'join', name: 'たろう\u2028はなこ', token }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: 'join', name: 'たろう\u2029はなこ', token }).success).toBe(false);
  });

  it('見えない書式の文字を含む名前を拒む（名前のかぶりの確認をすり抜けて、他人のふりをさせない）', () => {
    const token = makeToken();
    // ゼロ幅スペース: 「たろう」と同じに見えるが、NFKC で正規化しても別の名前になる
    expect(clientMessageSchema.safeParse({ type: 'join', name: 'たろう\u200B', token }).success).toBe(false);
    // 文字の向きを右から左に変える: 表示を逆にして、別の名前に見せかけられる
    expect(clientMessageSchema.safeParse({ type: 'join', name: '\u202Eうろた', token }).success).toBe(false);
    // BOM（ゼロ幅のノーブレークスペース）。前後にあると trim で除かれるので、途中に置く
    expect(clientMessageSchema.safeParse({ type: 'join', name: 'たろ\uFEFFう', token }).success).toBe(false);
  });

  it('ZWJ（U+200D）と空白だけの名前を拒む（画面には空の名前に見える）', () => {
    const token = makeToken();
    expect(clientMessageSchema.safeParse({ type: 'join', name: '\u200D', token }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: 'join', name: '\u200D\u200D', token }).success).toBe(false);
    // 外側が ZWJ なので、trim では間の空白が除かれない
    expect(clientMessageSchema.safeParse({ type: 'join', name: '\u200D \u200D', token }).success).toBe(false);
  });

  it.each([
    // 記号（So）なので Cc・Cf の検査は通るが、空のチップに見える
    ['点字の空白（U+2800）', '\u2800'],
    ['点字の空白と全角の空白', '\u2800\u3000\u2800'],
    // Cf ではないが、Default_Ignorable_Code_Point（表示しなくてよい文字）
    ['ハングルのフィラー（U+3164）', '\u3164'],
    ['異体字セレクタ（U+FE0F）と空白', '\uFE0F \uFE0F'],
  ])('%s だけの名前を拒む（画面には空の名前に見える）', (_case, name) => {
    expect(clientMessageSchema.safeParse({ type: 'join', name, token: makeToken() }).success).toBe(false);
  });

  it(`結合文字は、続けて${NAME_MAX_COMBINING_MARKS}つまで重ねられる`, () => {
    const token = makeToken();
    const marks = (count: number) => `た${'\u0301'.repeat(count)}ろう`;
    expect(clientMessageSchema.safeParse({ type: 'join', name: marks(NAME_MAX_COMBINING_MARKS), token }).success).toBe(
      true,
    );
    expect(
      clientMessageSchema.safeParse({ type: 'join', name: marks(NAME_MAX_COMBINING_MARKS + 1), token }).success,
    ).toBe(false);
  });

  it.each([
    // ZWJ も結合文字も前の文字と1つの文字（書記素）にまとまるので、間にはさんでも同じ文字の上に重なる
    ['ZWJ（U+200D）', 'た\u0301\u0301\u200D\u0301\u0301ろう'],
    // 異体字セレクタは結合文字（Mn）でもあるが、見えないので数えない。はさんでも重ねた数は減らない
    ['異体字セレクタ（U+FE0F）', 'た\u0301\u0301\uFE0F\u0301\u0301ろう'],
    ['ハングルのフィラー（U+3164）', 'た\u0301\u0301\u3164\u0301\u0301ろう'],
  ])('結合文字の間に %s をはさんでも、重ねすぎた名前を拒む', (_case, name) => {
    expect(clientMessageSchema.safeParse({ type: 'join', name, token: makeToken() }).success).toBe(false);
  });

  it.each([
    ['濁点を結合文字で付けた仮名', 'か\u3099き\u3099'],
    ['キーキャップの絵文字', '1\uFE0F\u20E3ばん'],
    ['声調の記号を2つ重ねたベトナム語', 'Vie\u0323\u0302t'],
    ['母音と声調の記号を重ねたタイ語', '\u0E17\u0E35\u0E48'],
    ['肌の色を変えた絵文字', '\u{1F44D}\u{1F3FD}'],
  ])('%s は通す', (_case, name) => {
    expect(clientMessageSchema.safeParse({ type: 'join', name, token: makeToken() }).success).toBe(true);
  });

  it('絵文字をつなぐ ZWJ（U+200D）は通す', () => {
    const token = makeToken();
    expect(clientMessageSchema.safeParse({ type: 'join', name: '👨‍👩‍👧‍👦ファミリー', token }).success).toBe(true);
    expect(clientMessageSchema.safeParse({ type: 'join', name: '🍣🍺🍣🍺🍣🍺', token }).success).toBe(true);
  });

  it('32バイトでない token を拒む', () => {
    expect(clientMessageSchema.safeParse({ type: 'resume', token: makeToken(31) }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: 'resume', token: makeToken(33) }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: 'resume', token: '' }).success).toBe(false);
  });

  it('base64url でない token と、パディング付きの token を拒む', () => {
    const token = makeToken();
    expect(clientMessageSchema.safeParse({ type: 'resume', token: `${token.slice(0, -1)}+` }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: 'resume', token: `${token}=` }).success).toBe(false);
  });

  it('32バイトを表さない43文字（最後の文字の余りのビットが0でない）を拒む', () => {
    // 43文字は258ビットなので、最後の文字の下2ビットは0でなければならない。B は 000001
    expect(clientMessageSchema.safeParse({ type: 'resume', token: `${'A'.repeat(42)}B` }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ type: 'resume', token: `${'A'.repeat(42)}E` }).success).toBe(true);
  });

  it('範囲外の choiceIndex を拒む', () => {
    const answer = { type: 'answer', questionId: 'q1', elapsedMs: 2_370 };
    expect(clientMessageSchema.safeParse({ ...answer, choiceIndex: 3 }).success).toBe(true);
    expect(clientMessageSchema.safeParse({ ...answer, choiceIndex: 4 }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ ...answer, choiceIndex: -1 }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ ...answer, choiceIndex: 1.5 }).success).toBe(false);
  });

  it('負の経過時間と、整数でない経過時間を拒む', () => {
    const answer = { type: 'answer', questionId: 'q1', choiceIndex: 0 };
    expect(clientMessageSchema.safeParse({ ...answer, elapsedMs: -1 }).success).toBe(false);
    expect(clientMessageSchema.safeParse({ ...answer, elapsedMs: 0.5 }).success).toBe(false);
  });

  it('知らない type を拒む', () => {
    expect(clientMessageSchema.safeParse({ type: 'cheat' }).success).toBe(false);
  });
});

describe('clientMessageSchema: participantId を本文に持たせない（S4・ADR 0004）', () => {
  it('どのメッセージの型にも participantId がない', () => {
    expectTypeOf<Extract<ClientMessage, { participantId: unknown }>>().toBeNever();
  });

  it('本文に participantId を書いて送っても、検査のあとには残らない', () => {
    const parsed = clientMessageSchema.parse({
      type: 'answer',
      participantId: '00000000-0000-4000-8000-000000000000',
      questionId: 'q1',
      choiceIndex: 0,
      elapsedMs: 1_000,
    });
    expect(parsed).not.toHaveProperty('participantId');
  });
});

describe('clientMessageSchema: ホストの進行操作', () => {
  it('どの進行操作も、対象の問題の番号を持てる', () => {
    for (const type of [
      'showQuestion',
      'startAnswering',
      'closeAnswering',
      'revealFastest',
      'showStandings',
      'retryQuestion',
    ] as const) {
      expect(clientMessageSchema.parse({ type, questionIndex: 2 })).toEqual({ type, questionIndex: 2 });
    }
    expect(clientMessageSchema.parse({ type: 'showFinalRanking' })).toEqual({ type: 'showFinalRanking' });
    expect(clientMessageSchema.parse({ type: 'endRoom' })).toEqual({ type: 'endRoom' });
  });

  it('問題の番号のない出題を拒む', () => {
    expect(clientMessageSchema.safeParse({ type: 'showQuestion' }).success).toBe(false);
  });

  it('進行操作と回答者のメッセージを見分けられる', () => {
    expect(isHostCommand(clientMessageSchema.parse({ type: 'startAnswering', questionIndex: 0 }))).toBe(true);
    expect(isHostCommand(clientMessageSchema.parse({ type: 'endRoom' }))).toBe(true);
    expect(isHostCommand(clientMessageSchema.parse({ type: 'resume', token: makeToken() }))).toBe(false);
  });
});

describe('decodeClientMessage', () => {
  it('JSON の文字列を検査して返す', () => {
    const token = makeToken();
    expect(decodeClientMessage(JSON.stringify({ type: 'resume', token }))).toEqual({
      success: true,
      data: { type: 'resume', token },
    });
  });

  it('JSON として読めない文字列や、文字列でない値は失敗にする', () => {
    expect(decodeClientMessage('{"type":')).toEqual({ success: false });
    expect(decodeClientMessage(new ArrayBuffer(8))).toEqual({ success: false });
  });

  it('長すぎる文字列は、JSON として読む前に失敗にする', () => {
    expect(decodeClientMessage(JSON.stringify({ type: 'endRoom', padding: 'x'.repeat(2_000) }))).toEqual({
      success: false,
    });
  });
});

describe('isTextFrameWithinLimit', () => {
  it('上限ちょうどの長さの文字列は通す', () => {
    expect(isTextFrameWithinLimit('x'.repeat(MAX_CLIENT_MESSAGE_LENGTH))).toBe(true);
  });

  it('上限を1文字でも超える文字列と、バイナリは通さない', () => {
    expect(isTextFrameWithinLimit('x'.repeat(MAX_CLIENT_MESSAGE_LENGTH + 1))).toBe(false);
    expect(isTextFrameWithinLimit(new ArrayBuffer(8))).toBe(false);
  });
});

const participantId = '7c0b6f5e-2a59-4a8e-9d3c-1f2e3d4c5b6a';
const room = { title: '内輪クイズ', questionCount: 10, phase: 'revealed', questionIndex: 2 } as const;

/** 送る前に通すのと同じ道を通し、端末が受け取る JSON にする */
function sent(message: Parameters<typeof encodeServerMessage>[0]): Record<string, unknown> {
  return JSON.parse(encodeServerMessage(message));
}

describe('serverMessageSchema: 入室の応答（ADR 0004）', () => {
  it('joined { participantId, room } と resumed { participantId, name, score, room } を送れる', () => {
    expect(sent({ type: 'joined', participantId, room })).toEqual({ type: 'joined', participantId, room });
    expect(sent({ type: 'resumed', participantId, name: 'たろう', score: 2_410, room })).toEqual({
      type: 'resumed',
      participantId,
      name: 'たろう',
      score: 2_410,
      room,
    });
  });

  it('joined は秘密を返さない（端末が持っている）', () => {
    expect(sent({ type: 'joined', participantId, room, token: 'x' } as never)).not.toHaveProperty('token');
  });
});

describe('serverMessageSchema: 出題に正解を含めない（S2・ADR 0002）', () => {
  it('出題と受付開始のメッセージの型に、正解のフィールドがない', () => {
    expectTypeOf<QuestionShown>().not.toHaveProperty('correctIndex');
    expectTypeOf<AnsweringStarted>().not.toHaveProperty('correctIndex');
  });

  it('正解を書き込んでしまっても、送る JSON からは落ちる', () => {
    const questionShown = {
      type: 'questionShown',
      questionId: 'q3',
      questionIndex: 2,
      questionCount: 10,
      text: '去年の忘年会で、部長が二次会で最初に歌った曲のジャンルは？',
      limitMs: 10_000,
      correctIndex: 1,
    } as const;
    expect(sent(questionShown)).not.toHaveProperty('correctIndex');

    const answeringStarted = {
      type: 'answeringStarted' as const,
      questionId: 'q3',
      choices: ['演歌', 'アニソン', '洋楽ロック', '歌っていない'],
      limitMs: 10_000,
      remainingMs: 10_000,
      correctIndex: 1,
    };
    expect(sent(answeringStarted)).not.toHaveProperty('correctIndex');
  });

  it('出題のときは、まだ選択肢を送らない（受付開始で送る）', () => {
    expectTypeOf<QuestionShown>().not.toHaveProperty('choices');
  });
});

const baseResult = {
  type: 'myResult',
  questionId: 'q3',
  correctIndex: 1,
  answer: { choiceIndex: 1, elapsedMs: 4_120 },
  correct: true,
  points: 705,
  bonusPoints: 0,
  totalScore: 1_876,
  remainingMaxPoints: 8_400,
} as const;

describe('serverMessageSchema: 早押しボーナス（F12）', () => {
  it('① 自分の結果に、この問題の得点のうちのボーナスの点を持たせる', () => {
    const position = { kind: 'leader', rankUp: 0, leadOverNext: 135 } as const;
    expect(sent({ ...baseResult, points: 1_175, bonusPoints: 200, position })).toMatchObject({
      points: 1_175,
      bonusPoints: 200,
    });
  });

  it('ボーナスの点は、もらえなかったときも0として必ず送る', () => {
    expectTypeOf<Pick<MyResult, 'bonusPoints'>>().toEqualTypeOf<{ bonusPoints: number }>();
    const position = { kind: 'hidden' } as const;
    expect(serverMessageSchema.safeParse({ ...baseResult, bonusPoints: -200, position }).success).toBe(false);
  });

  it('ボーナスの点を持たない前の API の結果も、0として受け取る（画面の Worker だけを先にデプロイしたとき）', () => {
    const position = { kind: 'hidden' } as const;
    const { bonusPoints: _, ...withoutBonus } = baseResult;
    expect(serverMessageSchema.parse({ ...withoutBonus, position })).toMatchObject({ points: 705, bonusPoints: 0 });
  });
});

describe('serverMessageSchema: 自分の位置（F15）', () => {
  it('1〜3位には順位を持たせる', () => {
    expect(sent({ ...baseResult, position: { kind: 'leader', rankUp: 0, leadOverNext: 135 } })).toMatchObject({
      position: { kind: 'leader', leadOverNext: 135 },
    });
    expect(sent({ ...baseResult, position: { kind: 'podium', rank: 3, rankUp: 2, gapToAbove: 435 } })).toMatchObject({
      position: { kind: 'podium', rank: 3, gapToAbove: 435 },
    });
  });

  it('4位以下の位置の型に、順位の数字がない', () => {
    expectTypeOf<Extract<PlayerPosition, { kind: 'chasing' }>>().not.toHaveProperty('rank');
  });

  it('4位以下へ送る位置には、順位の数字を入れても含まれない', () => {
    const message = sent({
      ...baseResult,
      position: { kind: 'chasing', rankUp: 5, gapToAbove: 224, gapToTop: 1_104, rank: 7 } as never,
    });
    expect(message.position).toEqual({ kind: 'chasing', rankUp: 5, gapToAbove: 224, gapToTop: 1_104 });
  });

  it('podium は2位と3位だけ（1位は leader、4位以下は chasing）', () => {
    for (const rank of [1, 4]) {
      expect(
        serverMessageSchema.safeParse({ ...baseResult, position: { kind: 'podium', rank, rankUp: 0, gapToAbove: 10 } })
          .success,
      ).toBe(false);
    }
  });

  it('順位が下がった幅は送らない（rankUp は0以上）', () => {
    expect(
      serverMessageSchema.safeParse({
        ...baseResult,
        position: { kind: 'chasing', rankUp: -2, gapToAbove: 38, gapToTop: 1_413 },
      }).success,
    ).toBe(false);
  });
});

describe('serverMessageSchema: 最後の2問は順位を伏せる（F15）', () => {
  it('伏せた位置の型は、順位にかかわる項目を持たない', () => {
    expectTypeOf<Extract<PlayerPosition, { kind: 'hidden' }>>().toEqualTypeOf<{ kind: 'hidden' }>();
  });

  it('① 自分の結果で、伏せた位置に順位や差を入れても含まれない', () => {
    const message = sent({
      ...baseResult,
      remainingMaxPoints: 1_200,
      position: { kind: 'hidden', rank: 3, rankUp: 2, gapToAbove: 435, gapToTop: 600 } as never,
    });
    expect(message.position).toEqual({ kind: 'hidden' });
  });

  const fastest = [
    { participantId, name: 'はなこ', elapsedMs: 2_480 },
    { participantId: '0b8e5f3a-6c1d-4e2f-8a9b-7c6d5e4f3a2b', name: '部長', elapsedMs: 3_100 },
  ];

  it('② 最速正解の発表で、伏せたときの型は一番順位を上げた人を持たない', () => {
    expectTypeOf<Extract<FastestRevealed, { ranksHidden: true }>>().not.toHaveProperty('biggestClimber');
  });

  it('② 最速正解の発表で、伏せたときは一番順位を上げた人を入れても含まれない', () => {
    const message = sent({
      type: 'fastest',
      questionId: 'q9',
      ranksHidden: true,
      correctIndex: 2,
      fastest,
      correctCount: 5,
      answeredCount: 18,
      biggestClimber: { participantId, name: 'はなこ', rankUp: 4 },
    } as never);
    expect(message).not.toHaveProperty('biggestClimber');
    expect(message).toMatchObject({ ranksHidden: true, correctCount: 5 });
  });

  it('② 伏せていないときは、一番順位を上げた人（上げた幅だけ）を持てる', () => {
    const message = sent({
      type: 'fastest',
      questionId: 'q3',
      ranksHidden: false,
      correctIndex: 1,
      fastest,
      correctCount: 8,
      answeredCount: 16,
      biggestClimber: { participantId, name: '経理のたなか', rankUp: 5, rank: 7 } as never,
    });
    expect(message.biggestClimber).toEqual({ participantId, name: '経理のたなか', rankUp: 5 });
  });

  it('最速正解者は3人まで', () => {
    const four = [...fastest, ...fastest];
    expect(
      serverMessageSchema.safeParse({
        type: 'fastest',
        questionId: 'q9',
        ranksHidden: true,
        correctIndex: 2,
        fastest: four,
        correctCount: 5,
        answeredCount: 18,
      }).success,
    ).toBe(false);
  });
});

describe('serverMessageSchema: ① 正解発表の選択肢のコメント（F20）', () => {
  const revealed = {
    type: 'revealed' as const,
    questionId: 'q3',
    correctIndex: 1,
    choiceCounts: [3, 8, 1],
    answeredCount: 12,
    participantCount: 18,
  };

  it('ホストへの revealed に、選択肢と同じ並びのコメントを持たせる', () => {
    const choiceComments = ['北海道は2番目', '', '国内では3番目'];
    expect(sent({ ...revealed, choiceComments })).toMatchObject({ choiceComments });
  });

  it('コメントを持たない前の API の revealed も、空の配列（コメントなし）として受け取る（画面の Worker だけを先にデプロイしたとき）', () => {
    expect(serverMessageSchema.parse(revealed)).toMatchObject({ choiceComments: [] });
  });

  it('コメントは選択肢の数の上限より多く持てない', () => {
    const choiceComments = Array.from({ length: 5 }, () => 'x');
    expect(serverMessageSchema.safeParse({ ...revealed, choiceComments }).success).toBe(false);
  });

  it('回答者への myResult はコメントを持たない（投影にだけ出す）', () => {
    expectTypeOf<MyResult>().not.toHaveProperty('choiceComments');
  });
});

describe('serverMessageSchema: 途中経過と最終ランキング', () => {
  const entry = { participantId, name: 'たろう', rank: 1, points: 1_000, totalScore: 2_980 };

  it('③ 途中経過は上位10人まで', () => {
    const standings = { type: 'standings', questionId: 'q3', questionIndex: 2, participantCount: 18 } as const;
    expect(
      serverMessageSchema.safeParse({ ...standings, entries: Array.from({ length: 10 }, () => entry) }).success,
    ).toBe(true);
    expect(
      serverMessageSchema.safeParse({ ...standings, entries: Array.from({ length: 11 }, () => entry) }).success,
    ).toBe(false);
  });

  describe('③ 途中経過の各行の順位の変化（rankChange）', () => {
    const standingsOf = (rankChange: unknown) => ({
      type: 'standings',
      questionId: 'q3',
      questionIndex: 2,
      participantCount: 18,
      entries: [{ ...entry, rankChange }],
    });
    const rankChangeOf = (message: unknown) => standingsSchema.parse(message).entries[0].rankChange;

    it('上がった幅・変わらない・下がった・途中参加と、何も出さない null を持てる', () => {
      for (const rankChange of [
        { kind: 'up', by: 3 },
        { kind: 'same' },
        { kind: 'down' },
        { kind: 'new' },
        null,
      ] as const) {
        expect(sent(standingsOf(rankChange) as Parameters<typeof sent>[0])).toMatchObject({
          entries: [{ rankChange }],
        });
      }
    });

    it('下がった幅は持たない。紛れ込んでも送る前に取り除く', () => {
      expectTypeOf<Extract<RankChange, { kind: 'down' }>>().toEqualTypeOf<{ kind: 'down' }>();
      const [row] = sent(standingsOf({ kind: 'down', by: 2 }) as Parameters<typeof sent>[0]).entries as {
        rankChange: unknown;
      }[];
      expect(row.rankChange).toEqual({ kind: 'down' });
    });

    it('上がった幅は1以上', () => {
      expect(serverMessageSchema.safeParse(standingsOf({ kind: 'up', by: 0 })).success).toBe(false);
      expect(serverMessageSchema.safeParse(standingsOf({ kind: 'up' })).success).toBe(false);
    });

    it('rankChange を持たない前の API の途中経過も、null として受け取る（画面の Worker だけを先にデプロイしたとき）', () => {
      expect(rankChangeOf({ ...standingsOf(null), entries: [entry] })).toBeNull();
    });

    it('最終ランキングの行は rankChange を持たない', () => {
      expectTypeOf<FinalRanking['entries'][number]>().not.toHaveProperty('rankChange');
    });
  });

  it('最終ランキングは全員の順位を持つ', () => {
    const { points: _, ...finalEntry } = entry;
    const entries = Array.from({ length: 50 }, () => finalEntry);
    expect(serverMessageSchema.safeParse({ type: 'finalRanking', questionCount: 10, entries }).success).toBe(true);
  });
});

describe('serverMessageSchema', () => {
  it('知らない type は送れない', () => {
    expect(() => encodeServerMessage({ type: 'secret' } as never)).toThrow(ZodError);
  });

  it('結果の型（MyResult）は ServerMessage に含まれる', () => {
    expectTypeOf<MyResult>().toExtend<ServerMessage>();
  });
});

describe('CLOSE_CODES', () => {
  it('アプリが使える 4000〜4999 に収まり、重ならない', () => {
    const codes = Object.values(CLOSE_CODES);
    for (const code of codes) {
      expect(code).toBeGreaterThanOrEqual(4_000);
      expect(code).toBeLessThanOrEqual(4_999);
    }
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('未確認の時間切れは 4408（T5・ADR 0004）', () => {
    expect(CLOSE_CODES.join_timeout).toBe(4_408);
  });

  it('Issue で決めた閉じる理由をすべて持つ', () => {
    expect(Object.keys(CLOSE_CODES).sort()).toEqual(
      [
        'connection_limit',
        'join_timeout',
        'message_violation',
        'name_taken',
        'replaced',
        'resume_failed',
        'room_ended',
        'room_full',
        'room_not_found',
      ].sort(),
    );
  });

  it('不正なメッセージや多すぎるメッセージを送り続ける接続は 4429（ADR 0017）', () => {
    expect(CLOSE_CODES.message_violation).toBe(4_429);
  });

  it('ない部屋・他人の部屋は 4404（S1・ADR 0004）', () => {
    expect(CLOSE_CODES.room_not_found).toBe(4_404);
  });
});
