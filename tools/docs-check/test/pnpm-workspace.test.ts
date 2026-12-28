import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type PnpmWorkspace = {
  minimumReleaseAge?: number;
  minimumReleaseAgeExclude?: string[];
  trustLockfile?: boolean;
};

const repoFile = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

describe('pnpm-workspace.yaml', () => {
  it('pnpm の公開待ち期間を弱める設定がない', () => {
    // 新しすぎる版を指定すると、pnpm は minimumReleaseAgeExclude を黙って足す。除外を残すと守りを素通りする。
    // trustLockfile も素通りさせる。minimumReleaseAge は、値を書くと組み込みの厳しさ（minimumReleaseAgeStrict の既定）が変わる
    const workspace = parse(repoFile('pnpm-workspace.yaml')) as PnpmWorkspace;
    expect(workspace.minimumReleaseAgeExclude).toBeUndefined();
    expect(workspace.minimumReleaseAge).toBeUndefined();
    expect(workspace.trustLockfile).toBeUndefined();
  });
});
