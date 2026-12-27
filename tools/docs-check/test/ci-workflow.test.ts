import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const readRepoFile = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

type Step = {
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};
type Job = {
  uses?: string;
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  steps?: Step[];
};
type Workflow = {
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  jobs: Record<string, Job>;
};

const ciWorkflow = parse(readRepoFile('.github/workflows/ci.yaml')) as Workflow;
const workflowFiles = readdirSync(new URL('../../../.github/workflows/', import.meta.url)).filter((file) =>
  /\.ya?ml$/.test(file),
);

const stepsOf = (jobId: string, workflow = ciWorkflow) => workflow.jobs[jobId]?.steps ?? [];
const indexOfRun = (steps: Step[], pattern: RegExp) => steps.findIndex(({ run }) => pattern.test(run ?? ''));

/**
 * run: の中に ${{ }} で直接埋め込んだ式を、値を問わずすべて返す。
 * Actions は ${{ }} をシェルに渡す前に文字列として埋め込むので、題名に `"; curl ... #` と書かれると、そのまま命令として動く。
 * 利用者が書ける値（github.event.* や github.head_ref）だけを止めると、step の出力や needs の outputs を通って届く題名を見落とす。
 * 式がどこから来たかをテストで見分けるのはやめ、すべて env: で渡して "$NAME" で読む決まりにする
 */
function expressionsInRun(text: string): string[] {
  const jobs = Object.values((parse(text) as Workflow).jobs);
  return (
    jobs
      .flatMap(({ steps }) => (steps ?? []).map(({ run }) => run ?? ''))
      // 式の中の文字列（format('{0}', …)）に } が入ることがあるので、[^}] ではなく、最初の }} までを最短で読む
      .flatMap((run) => [...run.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map(([, body = '']) => body.trim()))
  );
}

/**
 * gh actions-lock --verify が止めない uses: の書き方を返す（v0.4.1 で、2026-11-05 に確かめた）。
 * 外部の再利用する workflow は lock に載らず、存在しないファイルでも通る。@main や @v7 は lock に載せると通り、動く ref を古いコミットへ戻されても気づけない。
 * コンテナは lock に載らず、タグでも警告だけで通る。digest なら内容は固まるが、使っていないので例外を作らず、同じように止める
 */
function usesThatVerifyMisses(text: string): string[] {
  const jobs = Object.values((parse(text) as Workflow).jobs);
  const isLocal = (uses: string) => uses.startsWith('./');
  const reusableWorkflows = jobs.flatMap(({ uses }) => uses ?? []).filter((uses) => !isLocal(uses));
  const actions = jobs
    .flatMap(({ steps }) => (steps ?? []).flatMap(({ uses }) => uses ?? []))
    .filter((uses) => !isLocal(uses) && !/^[\w.-]+\/[\w./-]+@v\d+\.\d+\.\d+$/.test(uses));
  return [...reusableWorkflows, ...actions];
}

describe('expressionsInRun', () => {
  it.each([
    [
      'PR の題名を埋め込む',
      'jobs:\n  a:\n    steps:\n      - run: echo "${{ github.event.pull_request.title }}"\n',
      ['github.event.pull_request.title'],
    ],
    [
      'ブランチ名を埋め込む',
      'jobs:\n  a:\n    steps:\n      - run: git log ${{ github.head_ref }}\n',
      ['github.head_ref'],
    ],
    [
      '前の step の出力も止める（出力の中身は、その step が読んだ値しだい）',
      'jobs:\n  a:\n    steps:\n      - run: echo ${{ steps.x.outputs.path }}\n',
      ['steps.x.outputs.path'],
    ],
    [
      '1つの run: に2つあれば2つ返す',
      'jobs:\n  a:\n    steps:\n      - run: |\n          echo ${{ inputs.bump }}\n          echo ${{ needs.a.outputs.tag }}\n',
      ['inputs.bump', 'needs.a.outputs.tag'],
    ],
    [
      '式の中に } があっても見落とさない',
      "jobs:\n  a:\n    steps:\n      - run: echo ${{ format('{0}', github.head_ref) }}\n",
      ["format('{0}', github.head_ref)"],
    ],
    [
      '環境変数で渡すのはよい',
      'jobs:\n  a:\n    steps:\n      - run: echo "$T"\n        env:\n          T: ${{ github.event.pull_request.title }}\n',
      [],
    ],
    ['シェルの変数はよい', 'jobs:\n  a:\n    steps:\n      - run: echo "${GITHUB_OUTPUT}"\n', []],
  ])('%s', (_, workflow, expected) => {
    expect(expressionsInRun(workflow)).toEqual(expected);
  });
});

describe('run: への埋め込み（すべての workflow）', () => {
  it.each(workflowFiles)('%s の run: は、${{ }} を1つも埋め込まない', (file) => {
    // 値は env: で環境変数にして、シェルの変数として "$NAME" で読む
    expect(expressionsInRun(readRepoFile(`.github/workflows/${file}`))).toEqual([]);
  });
});

describe('usesThatVerifyMisses', () => {
  const stepUses = (uses: string) => `jobs:\n  a:\n    steps:\n      - uses: ${uses}\n`;
  const jobUses = (uses: string) => `jobs:\n  a:\n    uses: ${uses}\n`;

  it.each([
    ['全桁のタグの action はよい', stepUses('actions/checkout@v7.0.1'), []],
    ['サブフォルダーの action も全桁のタグならよい', stepUses('a/b/c@v1.2.3'), []],
    ['ローカルの action はよい', stepUses('./.github/actions/x'), []],
    ['ローカルの再利用する workflow はよい', jobUses('./.github/workflows/x.yaml'), []],
    ['短いタグの action は止める', stepUses('actions/checkout@v7'), ['actions/checkout@v7']],
    ['ブランチの action は止める', stepUses('actions/checkout@main'), ['actions/checkout@main']],
    [
      'SHA の action は止める（タグに書き換わるので書かない）',
      stepUses(`a/b@${'0'.repeat(40)}`),
      [`a/b@${'0'.repeat(40)}`],
    ],
    ['コンテナの action は止める', stepUses('docker://alpine:3'), ['docker://alpine:3']],
    ['コンテナは digest を付けても止める', stepUses('docker://alpine@sha256:abc'), ['docker://alpine@sha256:abc']],
    [
      '外部の再利用する workflow は全桁のタグでも止める',
      jobUses('a/b/.github/workflows/x.yaml@v1.2.3'),
      ['a/b/.github/workflows/x.yaml@v1.2.3'],
    ],
  ])('%s', (_, workflow, expected) => {
    expect(usesThatVerifyMisses(workflow)).toEqual(expected);
  });
});

describe('uses: の書き方（すべての workflow）', () => {
  it.each(workflowFiles)('%s は、--verify が止めない uses: を書かない', (file) => {
    expect(usesThatVerifyMisses(readRepoFile(`.github/workflows/${file}`))).toEqual([]);
  });
});

describe('mise-action の設定（すべての workflow）', () => {
  const miseSteps = workflowFiles.flatMap((file) => {
    const workflow = parse(readRepoFile(`.github/workflows/${file}`)) as Workflow;
    return Object.entries(workflow.jobs).flatMap(([jobId, job]) =>
      (job.steps ?? [])
        .filter(({ uses }) => uses?.startsWith('jdx/mise-action@'))
        .map((step) => ({ file, jobId, step })),
    );
  });

  it('mise 本体の版を固定し、どの job でも同じ版を使う', () => {
    expect(miseSteps.length).toBeGreaterThan(0);
    const versions = miseSteps.map(({ step }) => step.with?.version);
    for (const version of versions) {
      expect(version).toMatch(/^\d{4}\.\d+\.\d+$/);
    }
    expect(new Set(versions).size).toBe(1);
  });

  it('本番の deploy は、ほかの job が書き込めるキャッシュを読まない', () => {
    const deploy = miseSteps.filter(({ file, jobId }) => file === 'deploy.yaml' && jobId === 'deploy');
    expect(deploy).toHaveLength(1);
    expect(String(deploy[0]?.step.with?.cache)).toBe('false');
  });
});

describe('actions.lock の確認（ci.yaml の ci）', () => {
  const steps = stepsOf('ci');
  const install = steps.find(({ run }) => /gh extension install github\/gh-actions-lock/.test(run ?? ''));
  const verify = steps.find(({ run }) => /gh actions-lock/.test(run ?? ''));

  it('版を指定して入れた拡張の --verify で確かめる', () => {
    expect(install?.run).toMatch(/^gh extension install github\/gh-actions-lock --pin v\d+\.\d+\.\d+$/);
    // --verify-local は、lock の commit をタグの履歴の古いコミットにすり替えても通す（operations.md の表）
    expect(verify?.run).toBe('gh actions-lock --verify');
    expect(steps.indexOf(install ?? {})).toBeLessThan(steps.indexOf(verify ?? {}));
  });

  it('依存パッケージのコードが動く pnpm install より前に確かめる', () => {
    expect(steps.indexOf(verify ?? {})).toBeGreaterThanOrEqual(0);
    expect(steps.indexOf(verify ?? {})).toBeLessThan(indexOfRun(steps, /^pnpm install --frozen-lockfile$/));
  });

  it('GH_TOKEN は github.token を、この2つの step だけに渡す', () => {
    // job や workflow の env に置くと、pnpm install の postinstall やテストのコードからも読める
    expect(steps.filter(({ env }) => env?.GH_TOKEN !== undefined)).toEqual([install, verify]);
    expect(install?.env?.GH_TOKEN).toBe(`\${{ github.token }}`);
    expect(verify?.env?.GH_TOKEN).toBe(`\${{ github.token }}`);
    expect(ciWorkflow.jobs.ci?.env?.GH_TOKEN).toBeUndefined();
    expect(ciWorkflow.env?.GH_TOKEN).toBeUndefined();
  });
});

describe('必須にしない workflow（storybook.yaml・audit.yaml）', () => {
  const optionalWorkflows = [
    ['storybook.yaml', 'storybook'],
    ['audit.yaml', 'audit'],
  ] as const;

  it.each(optionalWorkflows)(
    '%s は secrets を読まず、読み取りだけの GITHUB_TOKEN を run: の step に渡さない',
    (file, jobId) => {
      // 依存パッケージや外の registry の答えを扱う job なので、読めるものを持たせない。
      // checkout と mise-action は既定で github.token を使う（リポジトリの取得と、GitHub の API の回数制限を避けるため）。
      // 権限を contents: read に絞り、どちらもあとの step に残さない設定にする
      const text = readRepoFile(`.github/workflows/${file}`);
      const workflow = parse(text) as Workflow;
      expect(text).not.toMatch(/\bsecrets\.|\bgithub\.token\b/);
      expect(workflow.permissions).toEqual({ contents: 'read' });
      expect(workflow.jobs[jobId]?.permissions).toBeUndefined();
      const steps = stepsOf(jobId, workflow);
      const checkout = steps.find(({ uses }) => uses?.startsWith('actions/checkout@'));
      // false でないと、token を git の設定に書き、あとの step の git から使える
      expect(String(checkout?.with?.['persist-credentials'])).toBe('false');
      const mise = steps.find(({ uses }) => uses?.startsWith('jdx/mise-action@'));
      // 既定の false なら token は action の中だけで使う。書くと MISE_GITHUB_TOKEN としてあとの step に渡る
      expect(mise?.with?.persist_github_token).toBeUndefined();
    },
  );
});
