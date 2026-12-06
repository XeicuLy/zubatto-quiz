import type { Plugin } from 'vite';

// 中身に --> を含まないコメント。最短一致（[\s\S]*?）にすると、行ごと消す形が次のコメントの --> まで伸び、あいだの要素を食べる
const COMMENT = String.raw`<!--(?:(?!-->)[\s\S])*-->`;
// コメントだけの行。前のインデントと行末の改行ごと消し、空白だけの行を残さない
const COMMENT_LINE = new RegExp(String.raw`^[ \t]*${COMMENT}[ \t]*(?:\r?\n|$)`, 'gm');
const INLINE_COMMENT = new RegExp(COMMENT, 'g');

/**
 * HTML のコメント（<!-- -->）を消す。コメントだけの行は行ごと、ほかの要素と同じ行のものはコメントだけを消す。
 * index.html にはインラインのスクリプトとスタイルがない（test/static-files.test.ts）ので、その中身を壊すことはない
 */
export function removeHtmlComments(html: string): string {
  return html.replace(COMMENT_LINE, '').replace(INLINE_COMMENT, '');
}

/**
 * ビルドした index.html から HTML のコメントを消す Vite のプラグイン。Vite は JS と CSS は minify するが HTML はしないので、
 * index.html に書いた設計のメモが、DevTools の Elements にそのまま出る。元の index.html のコメントは残す。
 * vite dev では動かさない（apply: 'build'）。order: 'post' で、Vite が <script> と <link> を差し込んだあとの HTML を受け取る
 */
export function stripHtmlComments() {
  return {
    name: 'strip-html-comments',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: (html: string) => removeHtmlComments(html) },
  } as const satisfies Plugin;
}
