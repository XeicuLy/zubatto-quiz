import type { ReactCompilerOptions } from '@vitejs/plugin-react';

/**
 * React Compiler（Rust 版の oxc-transform-react）の設定。react({ compiler: reactCompilerOptions }) で渡す。
 * 本番ビルド・vitest・Storybook が同じ変換を使うよう、vite.config.ts・vitest.config.ts・.storybook/vite.config.ts がここを読む
 */
export const reactCompilerOptions = {
  // 既定の none では、Compiler が読めない部品をエラーなしで飛ばし、メモ化が効かなくなっても気づけない
  panicThreshold: 'all_errors',
} satisfies ReactCompilerOptions;
