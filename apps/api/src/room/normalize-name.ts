import { removeInvisibleCharacters } from '@zubatto-quiz/protocol';

/**
 * 名前のかぶりを確かめるための形にする（F2・ADR 0004）。participants.normalized_name に入れ、一意制約で止める。
 * 表示名は変えたくないので、この値は比べるためだけに使い、画面には出さない。
 *
 * - 全角と半角（「ＴＡＲＯ」と「TARO」、「ﾀﾛｳ」と「タロウ」）は同じ名前とみなす
 * - 英字の大文字と小文字は区別する
 * - 見えない文字を足しただけの名前は同じとみなす。protocol の playerNameSchema は制御文字（Cc）と書式の文字（Cf）を拒むが、
 *   ZWJ や、Cf でない見えない文字（異体字セレクタ、ハングルのフィラー、点字の空白など）は、ほかの文字といっしょなら通すため。
 *   除く文字の集合は、playerNameSchema が空の名前を見分けるときと同じ removeInvisibleCharacters のもの
 * - 見えない文字だけの名前は空文字列になる。playerNameSchema が先に断るが、join も念のため断る
 * - 似た形の別の文字（キリル文字の「а」とラテン文字の「a」など）は、まとめない。別の人の名前を断ってしまうため（脅威モデルの受け入れたリスク）
 */
export function normalizeName(name: string): string {
  // 1. 見えない文字（ZWJ を含む Default_Ignorable_Code_Point と、点字の空白）をすべて取り除く
  // 2. NFKC で正規化する（全角の英数字が半角に、半角のカタカナが全角になる）。1 で除いて初めて隣り合う「か」と濁点も、
  //    ここで「が」に合成する。NFKC が見えない文字を新しく作ることはないので、1 と 2 を1回ずつで足りる
  // 3. 前後の空白を除く。見えない文字の内側に空白があると、1 で除いて初めて外側に出てくる。NFKC で空白になる文字もあるので、最後に行う
  return removeInvisibleCharacters(name).normalize('NFKC').trim();
}
