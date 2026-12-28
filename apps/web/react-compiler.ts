import type { ReactCompilerOptions } from '@vitejs/plugin-react';

/** React Compiler の設定。本番ビルド・vitest・Storybook が同じ変換を使うよう、3つの設定ファイルがここを読む */
export const reactCompilerOptions = {
  // 既定の none では、Compiler が読めない部品をエラーなしで飛ばし、メモ化が効かなくなっても気づけない
  panicThreshold: 'all_errors',
} satisfies ReactCompilerOptions;
