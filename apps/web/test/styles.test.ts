// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildCss, themeVariablesOf, valueOf, variablesOf } from './compiled-css';

/**
 * 役割の名前（shadcn/ui の名前、ADR 0007）。
 * 明るい面（管理画面）は :root、暗い面（進行画面・回答者画面）は .stage の中で値が入れ替わる。
 * 文字が背景から読めるかは contrast.test.ts が測る
 */
const surfaceRoles = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'destructive-foreground',
  'border',
  'input',
  'ring',
] as const;

describe('styles.css の @theme（T1 のトークン）', () => {
  it('飾り文字と本文のフォントを、同じオリジンから配る（CSP の font-src を広げない）', async () => {
    const css = await buildCss([]);

    expect(css).toMatch(/font-family: ['"]Dela Gothic One['"]/);
    expect(css).toMatch(/font-family: ['"]M PLUS 1 Variable['"]/);
    expect(css).not.toMatch(/url\(["']?https?:/);
  });
});

describe('字体の役割（飾り文字は投影の数字・順位とロゴだけ）', () => {
  it('投影の数字（font-numeral）とロゴ（font-logo）は Dela Gothic One、本文は M PLUS 1', async () => {
    const variables = themeVariablesOf(await buildCss(['font-numeral', 'font-logo', 'font-sans']));

    expect(valueOf(variables, '--font-numeral')).toMatch(/^['"]Dela Gothic One['"]/);
    expect(valueOf(variables, '--font-logo')).toBe(valueOf(variables, '--font-numeral'));
    expect(valueOf(variables, '--font-sans')).toMatch(/^['"]M PLUS 1 Variable['"]/);
  });

  it('太字の中でも、太さが 400 しかない Dela Gothic One をブラウザに太らせない', async () => {
    const css = await buildCss([]);
    const base = css
      .split('@layer ')
      .filter((block) => block.startsWith('base {'))
      .join('');

    expect(base).toMatch(/(?:^|\n)\s*html \{[^}]*font-synthesis-weight: none;/);
  });
});

describe('役割で名前を付けた色（ADR 0007）', () => {
  it('面ごとの値は上の表の役割だけで、明るい面と暗い面で同じ名前がそろう', async () => {
    const css = await buildCss([]);
    const roles = surfaceRoles.map((role) => `--${role}`).sort();

    expect([...variablesOf(css, ':root').keys()].sort()).toEqual(roles);
    expect([...variablesOf(css, '.stage').keys()].sort()).toEqual(roles);
  });

  it.each(surfaceRoles)('bg-%s は、面ごとに入れ替わる変数を直接読む', async (role) => {
    expect(await buildCss([`bg-${role}`])).toContain(`background-color: var(--${role})`);
  });

  it('部品の dark: は、暗い面（.stage とその中）で効く', async () => {
    expect(await buildCss(['dark:bg-input'])).toContain(':where(.stage, .stage *)');
  });

  it('shadcn の init が足す、今の見た目を変える指定を入れない', async () => {
    const css = await buildCss(['font-sans', 'rounded-lg']);

    // 本文の字体は M PLUS 1 のまま（Geist にしない）
    expect(css).toMatch(/--font-sans: ['"]M PLUS 1 Variable['"]/);
    expect(css).not.toContain('Geist');
    // 角の丸みは Tailwind の既定のまま
    expect(css).toContain('--radius-lg: 0.5rem');
    // body の背景や、すべての要素の枠の色に、役割の色を当てない。--ring はフォーカスリング（下の describe）だけが使う
    expect(css.replace(focusVisibleRuleOf(css), '')).not.toMatch(/var\(--(background|foreground|border|ring)\)/);
  });
});

/**
 * @layer base の :focus-visible のルール（ブロックの中身）。ちょうど1つあることも確かめる。
 * styles.css に書いた @layer base は、preflight とは別のブロックとして utilities より後ろに出る（層の順番は先頭の宣言で決まる）
 */
function focusVisibleRuleOf(css: string): string {
  const base = css
    .split('@layer ')
    .filter((block) => block.startsWith('base {'))
    .join('');
  const rules = [...base.matchAll(/(?:^|\n)\s*:focus-visible \{([^}]*)\}/g)];
  expect(rules, ':focus-visible のルールがちょうど1つある').toHaveLength(1);
  return rules[0][1];
}

describe('余白の段（8px を基本にした4段）', () => {
  it('余白の名前が、回答者画面の列の幅（max-w-md）を変えない', async () => {
    expect(await buildCss(['max-w-md'])).toContain('max-width: var(--container-md)');
  });
});

describe('全体に効くフォーカスリング（ADR 0007）', () => {
  it('フォーカスの黄は、デジタル庁デザインシステムの Yellow-300（#ffd43d）で、面で変わらない', async () => {
    const css = await buildCss(['ring-focus']);

    expect(valueOf(themeVariablesOf(css), '--color-focus')).toBe('oklch(0.883 0.164 92)');
    expect(variablesOf(css, ':root').has('--focus')).toBe(false);
  });

  it(':focus-visible に、面ごとの --ring の outline 4px と、その内側の黄の ring 2px を重ねる', async () => {
    const rule = focusVisibleRuleOf(await buildCss([]));

    expect(rule).toContain('outline-width: 4px');
    expect(rule).toContain('outline-offset: 2px');
    expect(rule).toContain('outline-color: var(--ring)');
    expect(rule).toContain('0 0 0 calc(2px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor)');
    expect(rule).toContain('--tw-ring-color: var(--color-focus)');
  });

  it('キーボードで移った欄を、画面の下に固定した帯（--fixed-bar-height）の上までスクロールする', async () => {
    const css = await buildCss([]);
    const base = css
      .split('@layer ')
      .filter((block) => block.startsWith('base {'))
      .join('');

    // 帯のない画面では変数がないので、余白は 0 にする
    expect(base).toMatch(/(?:^|\n)\s*html \{[^}]*scroll-padding-bottom: var\(--fixed-bar-height, 0px\);/);
  });

  it('早押しパネルの影（shadow-panel）と黄の ring は、打ち消し合わずに重なる', async () => {
    const css = await buildCss(['shadow-panel']);
    const shadowOf = (rule: string) => rule.match(/box-shadow: ([^;]+);/)?.[1];

    // どちらも Tailwind の影の変数をつないだ同じ式なので、影は --tw-shadow、ring は --tw-ring-shadow に入る
    expect(shadowOf(focusVisibleRuleOf(css))).toBeDefined();
    expect(shadowOf(focusVisibleRuleOf(css))).toBe(shadowOf(css.slice(css.indexOf('.shadow-panel {'))));
  });

  it('focus-target は、フォーカスを移すだけの投影の見出しから、outline と黄の ring の両方を消す', async () => {
    const rule = (await buildCss(['focus-target'])).match(/\.focus-target:focus \{([^}]*)\}/)?.[1];

    expect(rule).toContain('outline-style: none');
    // カンマのあとの空白は Tailwind の版で変わる。どちらも「代わりの値は空」で意味は同じ
    expect(rule).toMatch(
      /--tw-ring-shadow: var\(--tw-ring-inset, ?\) 0 0 0 calc\(0px \+ var\(--tw-ring-offset-width\)\)/,
    );
  });
});
