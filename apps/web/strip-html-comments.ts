import type { Plugin } from 'vite';

// 中身に --> を含まないコメント。最短一致（[\s\S]*?）にすると、行ごと消す形が次のコメントの --> まで伸び、あいだの要素を食べる
const COMMENT = String.raw`<!--(?:(?!-->)[\s\S])*-->`;
// コメントだけの行。前のインデントと行末の改行ごと消し、空白だけの行を残さない
const COMMENT_LINE = new RegExp(String.raw`^[ \t]*${COMMENT}[ \t]*(?:\r?\n|$)`, 'gm');
const INLINE_COMMENT = new RegExp(COMMENT, 'g');

/** HTML のコメントを消す。コメントだけの行は、行ごと消す */
// index.html にはインラインのスクリプトとスタイルがないので、その中身を壊すことはない
export function removeHtmlComments(html: string): string {
  return html.replace(COMMENT_LINE, '').replace(INLINE_COMMENT, '');
}

/** ビルドした index.html からコメントを消す Vite のプラグイン。元のファイルのコメントは残し、vite dev では動かない */
// Vite は HTML を minify しないので、そのままだと設計のメモがブラウザの DevTools に出る。
// order: 'post' で、Vite が <script> と <link> を差し込んだあとの HTML を受け取る
export function stripHtmlComments() {
  return {
    name: 'strip-html-comments',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: (html: string) => removeHtmlComments(html) },
  } as const satisfies Plugin;
}
