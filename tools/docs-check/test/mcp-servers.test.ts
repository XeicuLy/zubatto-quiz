import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

type McpServer = { type?: string; command?: string; args?: string[]; url?: string };

const readRepoFile = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

/**
 * 開発用の MCP のサーバーが、起動するときに取ってくるパッケージの指定を返し、版を決めていなければ null を返す（版を決めていれば undefined）。
 * npx と uvx は起動のたびに書いた指定で取ってくるので、@latest・版のない名前・git の参照は、上流の最新がそのまま手元で動く。
 * 遠くのサーバー（http・sse）は手元でコードを動かさないので見ない。知らない command は、黙って通さずに例外にする
 */
function unpinnedPackage(server: McpServer): string | null | undefined {
  const { type, command, args = [] } = server;
  if (type === 'http' || type === 'sse') return undefined;
  const positional = args.filter((arg) => !arg.startsWith('-'));
  if (command === 'npx') {
    const spec = positional[0] ?? '';
    return /^(@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+$/.test(spec) ? undefined : spec;
  }
  if (command === 'uvx') {
    const from = args.indexOf('--from');
    const spec = (from >= 0 ? args[from + 1] : positional[0]) ?? '';
    return /^[\w.-]+==\d+\.\d+\.\d+$/.test(spec) ? undefined : spec;
  }
  throw new Error(`知らない command: ${command}`);
}

describe('unpinnedPackage', () => {
  it.each([
    ['npx の全桁の版はよい', { command: 'npx', args: ['-y', '@a/b@1.2.3'] }, undefined],
    ['npx の scope のない名前も、全桁の版ならよい', { command: 'npx', args: ['c@0.0.86'] }, undefined],
    ['npx の @latest は止める', { command: 'npx', args: ['@a/b@latest'] }, '@a/b@latest'],
    ['npx の版のない名前は止める', { command: 'npx', args: ['-y', '@a/b'] }, '@a/b'],
    ['npx の範囲の指定は止める', { command: 'npx', args: ['@a/b@^1.2.3'] }, '@a/b@^1.2.3'],
    ['uvx の --from の全桁の版はよい', { command: 'uvx', args: ['--from', 'a-b==2.1.0', 'a', 'start'] }, undefined],
    // npx と同じ形なので、Renovate が npm の同じ名前のパッケージのバージョンに上げてしまう
    ['uvx の名前@版は止める（== で書く）', { command: 'uvx', args: ['a@2.1.0'] }, 'a@2.1.0'],
    [
      'uvx の版のない git の参照は止める',
      { command: 'uvx', args: ['--from', 'git+https://github.com/a/b', 'b'] },
      'git+https://github.com/a/b',
    ],
    [
      'uvx の git の参照は、commit を付けても止める（PyPI の版で書く）',
      { command: 'uvx', args: ['--from', `git+https://github.com/a/b@${'0'.repeat(40)}`, 'b'] },
      `git+https://github.com/a/b@${'0'.repeat(40)}`,
    ],
    ['uvx の範囲の指定は止める', { command: 'uvx', args: ['--from', 'a>=2', 'a'] }, 'a>=2'],
    ['http のサーバーは見ない', { type: 'http', url: 'https://example.com/mcp' }, undefined],
  ])('%s', (_, server, expected) => {
    expect(unpinnedPackage(server)).toBe(expected);
  });

  it('知らない command は例外にする（版の書き方を知らないものを、黙って通さない）', () => {
    expect(() => unpinnedPackage({ command: 'docker', args: ['run', 'a/b'] })).toThrow('知らない command');
  });
});

describe('開発用の MCP のサーバー（.mcp.json）', () => {
  const { mcpServers } = JSON.parse(readRepoFile('.mcp.json')) as { mcpServers: Record<string, McpServer> };

  it.each(Object.entries(mcpServers))('%s は、取ってくるパッケージの版を決めている', (_, server) => {
    // 版は Renovate が上げる（.github/renovate.json）。全桁で書いていないものは、見つけられずに古いまま残る
    expect(unpinnedPackage(server)).toBeUndefined();
  });
});
