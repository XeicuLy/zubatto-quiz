import { defineProject } from 'vitest/config';

// 設定と workflow が、リポジトリの今の形とずれていないかを確かめる
export default defineProject({
  test: {
    name: 'docs',
    environment: 'node',
  },
});
