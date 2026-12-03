import { playerNameSchema, removeInvisibleCharacters } from '@zubatto-quiz/protocol';
import { describe, expect, it } from 'vitest';

import { normalizeName } from './normalize-name';

describe('名前のかぶりを確かめるための正規化（F2・ADR 0004）', () => {
  it.each([
    ['全角の英数字と半角', 'ＴＡＲＯ１', 'TARO1'],
    ['半角のカタカナと全角', 'ﾀﾛｳ', 'タロウ'],
    ['前後の空白（全角の空白も）', '\u3000たろう ', 'たろう'],
    ['前後にいろいろな幅の空白（EM SPACE）', '\u2003たろう', 'たろう'],
    ['ZWJ（U+200D）を足しただけの名前', 'たろう\u200D', 'たろう'],
    ['間に ZWJ をはさんだ名前', 'た\u200Dろう', 'たろう'],
    ['ZWJ の内側に空白がある名前', '\u200D たろう', 'たろう'],
    // 次の文字は Cc・Cf ではないので protocol の検査を通るが、見えない（Unicode の Default_Ignorable_Code_Point）
    ['異体字セレクタ（U+FE0F）を足した名前', 'たろう\uFE0F', 'たろう'],
    ['ハングルのフィラー（U+3164）を足した名前', 'たろう\u3164', 'たろう'],
    ['半角のハングルのフィラー（U+FFA0）を足した名前', '\uFFA0たろう', 'たろう'],
    ['結合書記素接続子（U+034F）をはさんだ名前', 'た\u034Fろう', 'たろう'],
    // 記号（So）で Default_Ignorable_Code_Point でもないが、空白に見える
    ['点字の空白（U+2800）をはさんだ名前', 'た\u2800ろう', 'たろう'],
    // 見えない文字を除いて初めて隣り合う文字も、NFKC で合成する（除くのが NFKC より後だと「か」と濁点が別のまま残る）
    ['点字の空白をはさんで濁点を付けた仮名', 'か\u2800\u3099', 'が'],
    ['異体字セレクタをはさんで濁点を付けた仮名', 'か\uFE0F\u3099', 'が'],
    ['異体字セレクタをはさんで半角の濁点を付けた半角のカタカナ', 'ｶ\uFE0Fﾞ', 'ガ'],
  ])('%s は同じ名前とみなす', (_case, name, expected) => {
    expect(normalizeName(name)).toBe(normalizeName(expected));
  });

  it('英字の大文字と小文字は区別する', () => {
    expect(normalizeName('Taro')).not.toBe(normalizeName('taro'));
  });

  it('間の空白は残す', () => {
    expect(normalizeName('山田 太郎')).toBe('山田 太郎');
  });

  // 片方だけが見えない文字を除くと、検査を通った名前が DO で invalid_message になる（画面は理由を出せない）。
  // 両方が protocol の removeInvisibleCharacters を使うことを、すべての文字で確かめる
  it('1文字の名前は、protocol の検査を通るときだけ、正規化しても空にならない', () => {
    const mismatches: string[] = [];
    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
      // サロゲートは1つでは文字にならない
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
        continue;
      }
      const name = String.fromCodePoint(codePoint);
      // 制御文字と書式の文字は、見えるかどうかにかかわらず検査が断る
      if (/[\p{Cc}\p{Cf}]/u.test(name)) {
        continue;
      }
      if (playerNameSchema.safeParse(name).success !== (normalizeName(name) !== '')) {
        mismatches.push(`U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  // normalizeName は見えない文字を除いてから NFKC を1回だけかける。NFKC が見えない文字を作る文字があると、それが残る
  it('NFKC は、見えない文字でない文字から見えない文字を作らない', () => {
    const leftovers: string[] = [];
    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
        continue;
      }
      const normalized = normalizeName(String.fromCodePoint(codePoint));
      if (removeInvisibleCharacters(normalized) !== normalized) {
        leftovers.push(`U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`);
      }
    }
    expect(leftovers).toEqual([]);
  });
});
