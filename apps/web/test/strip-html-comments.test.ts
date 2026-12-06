// @vitest-environment node
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { removeHtmlComments, stripHtmlComments } from '../strip-html-comments.ts';

const readIndexHtml = () => readFile(new URL('../index.html', import.meta.url), 'utf8');

describe('removeHtmlComments', () => {
  it('コメントだけの行は、インデントと改行ごと消す', () => {
    const html = ['<head>', '  <!-- メモ -->', '  <title>ズバクイ</title>', '</head>'].join('\n');

    expect(removeHtmlComments(html)).toBe(['<head>', '  <title>ズバクイ</title>', '</head>'].join('\n'));
  });

  it('何行にもわたるコメントも、行ごと消す', () => {
    const html = ['<body>', '  <!--', '    メモ', '  -->', '  <div id="app"></div>', '</body>'].join('\n');

    expect(removeHtmlComments(html)).toBe(['<body>', '  <div id="app"></div>', '</body>'].join('\n'));
  });

  it('ほかの要素と同じ行のコメントは、コメントだけ消す', () => {
    expect(removeHtmlComments('  <div id="app"></div><!-- メモ -->\n')).toBe('  <div id="app"></div>\n');
  });

  // 行ごと消す形が、次のコメントの --> まで伸びて、あいだの要素を食べない
  it('コメントのあとに要素が続く行では、次のコメントまでを消さない', () => {
    const html = ['  <!-- a --> <p>x</p>', '  <!-- b -->', '  <p>y</p>'].join('\n');

    expect(removeHtmlComments(html)).toBe(['   <p>x</p>', '  <p>y</p>'].join('\n'));
  });

  it('index.html のコメントをすべて消し、要素は残す', async () => {
    const html = removeHtmlComments(await readIndexHtml());

    expect(html).not.toContain('<!--');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).toContain('<script type="module" src="/src/main.tsx"></script>');
    expect(html).toContain('<title>ズバクイ</title>');
    // コメントを消したあとに、空白だけの行を残さない
    expect(html).not.toMatch(/^[ \t]*$\n/m);
  });

  // 元のコメントは設計のメモとして残し、消すのはビルド結果だけにする
  it('元の index.html のコメントには手を付けない', async () => {
    expect(await readIndexHtml()).toContain('<!--');
  });
});

describe('stripHtmlComments（Vite のプラグイン）', () => {
  it('vite build のときだけ動く（vite dev では元の HTML のまま）', () => {
    expect(stripHtmlComments().apply).toBe('build');
  });

  // 'post' なら、Vite が <script> と <link> を差し込んだあとの HTML を受け取る
  it('Vite が差し込んだ要素を残し、コメントだけを消す', () => {
    const { order, handler } = stripHtmlComments().transformIndexHtml;
    const built = [
      '<head>',
      '  <!-- メモ -->',
      '  <meta name="robots" content="noindex, nofollow" />',
      '  <script type="module" crossorigin src="/assets/index-abc.js"></script>',
      '  <link rel="stylesheet" crossorigin href="/assets/index-abc.css">',
      '</head>',
    ].join('\n');

    expect(order).toBe('post');
    expect(handler(built)).toBe(
      [
        '<head>',
        '  <meta name="robots" content="noindex, nofollow" />',
        '  <script type="module" crossorigin src="/assets/index-abc.js"></script>',
        '  <link rel="stylesheet" crossorigin href="/assets/index-abc.css">',
        '</head>',
      ].join('\n'),
    );
  });
});
