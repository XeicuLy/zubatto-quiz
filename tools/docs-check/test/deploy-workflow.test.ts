import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const readRepoFile = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
type Job = {
  needs?: string | string[];
  environment?: string;
  env?: Record<string, string>;
  steps?: Step[];
};
type Workflow = {
  env?: Record<string, string>;
  jobs: Record<string, Job>;
};
type PackageJson = { name: string; scripts?: Record<string, string> };

const workflow = parse(readRepoFile('.github/workflows/deploy.yaml')) as Workflow;
const ciWorkflow = parse(readRepoFile('.github/workflows/ci.yaml')) as Workflow;

const packageJsonOf = (dir: string) => JSON.parse(readRepoFile(`${dir}package.json`)) as PackageJson;
const rootPackage = packageJsonOf('');
const apiPackage = packageJsonOf('apps/api/');
const webPackage = packageJsonOf('apps/web/');

/**
 * root のスクリプトをたどり、最後に動くパッケージのスクリプトの中身を返す。
 * root のスクリプトは `pnpm --filter <パッケージ名> run <スクリプト名>` の形で、パッケージのスクリプトを呼ぶ
 */
function resolveRootScript(name: string): string {
  const script = rootPackage.scripts?.[name];
  if (script === undefined) throw new Error(`root の package.json に ${name} がない`);
  const [, packageName, packageScript = ''] = script.match(/^pnpm --filter (\S+) run (\S+)$/) ?? [];
  const target = [apiPackage, webPackage].find((pkg) => pkg.name === packageName);
  const resolved = target?.scripts?.[packageScript];
  if (resolved === undefined) throw new Error(`root の ${name}（${script}）が呼ぶスクリプトがない`);
  return resolved;
}

/** step が `pnpm run <名前>` で呼ぶ root のスクリプトの名前 */
const rootScriptsOf = ({ run }: Step) => [...(run ?? '').matchAll(/^pnpm run (\S+)$/gm)].map(([, name]) => name ?? '');

/** job か step の中で secrets.<名前> として読んでいる secret の名前 */
const secretsReadBy = (target: Job | Step) =>
  [...JSON.stringify(target).matchAll(/secrets\.(\w+)/g)].map(([, name]) => name);

/** Cloudflare のトークンかアカウント ID を読む step か */
const readsCloudflareSecret = (step: Step) => secretsReadBy(step).some((name) => name?.startsWith('CLOUDFLARE_'));

/** JSONC（wrangler.jsonc）を読む。行のコメントを消せば、末尾のカンマごと YAML として読める（YAML は JSON を含む） */
const readJsonc = (path: string): unknown => parse(readRepoFile(path).replace(/^\s*\/\/.*$/gm, ''));

const needsOf = (job: Job) => [job.needs ?? []].flat();

/** job が needs で（直接か、前の job を通して）待つ job の ID */
const ancestorsOf = (id: string): string[] =>
  needsOf(workflow.jobs[id] ?? {}).flatMap((need) => [need, ...ancestorsOf(need)]);

/** CI の結果を確かめ、版を決めるだけの job。本番には触らない */
const VERIFY_CI = 'verify-ci';
/** デプロイのあとにタグ・Release・CHANGELOG の PR を作る job。production ではなく release の Environment を使う */
const RELEASE = 'release';
const deployJobIds = Object.keys(workflow.jobs).filter((id) => id !== VERIFY_CI && id !== RELEASE);

const MIGRATE = 'db:migrate:remote';
const DEPLOY_API = 'deploy:api';
const DEPLOY_WEB = 'deploy:web';
/** トークンを読む step が呼んでよい root のスクリプト。この順に呼ぶ */
const ALL = [MIGRATE, DEPLOY_API, DEPLOY_WEB];
/** 画面のビルド。トークンを読まない step で、トークンを読む最初の step より前に動かす */
const BUILD_WEB = 'build:web';

const deploy = workflow.jobs.deploy ?? {};
const verifyCi = workflow.jobs[VERIFY_CI] ?? {};
const stepNamed = (job: Job, name: string) => (job.steps ?? []).find((step) => step.name === name);

describe('本番のデプロイの workflow（.github/workflows/deploy.yaml・ADR 0005・0012）', () => {
  it('Environment（production）を使う job は1つだけにする', () => {
    // 承認は production を使う job ごとに求められるので、1つにまとめて、承認を1回にする（ADR 0010 の E3）。
    // reviewers は production に残す。承認だけの job を置いて production から外すと、トークンのそばの守りがなくなる（ADR 0009）
    const production = Object.entries(workflow.jobs).filter(([, job]) => job.environment === 'production');
    expect(production.map(([id]) => id)).toEqual(deployJobIds);
    expect(deployJobIds).toEqual(['deploy']);
  });

  it('本番に触る job は、どれも needs をたどると verify-ci を待つ', () => {
    // あとから job を足したときに、needs を書き忘れて CI を確かめずに動くことがないように
    expect(deployJobIds.length).toBeGreaterThan(0);
    for (const id of deployJobIds) {
      expect(ancestorsOf(id)).toContain(VERIFY_CI);
    }
  });
});

describe('deploy の最初の確かめ直し（Recheck release base・ADR 0012）', () => {
  const steps = deploy.steps ?? [];
  const guard = stepNamed(deploy, 'Recheck release base');
  const guardIndex = steps.indexOf(guard ?? {});

  it('secret を読むどの step よりも前、依存のコードが動く pnpm install よりも前にある', () => {
    const firstSecretStep = steps.findIndex((step) => secretsReadBy(step).length > 0);
    const install = steps.findIndex(({ run }) => run?.startsWith('pnpm install'));
    expect(guardIndex).toBeGreaterThanOrEqual(0);
    expect(firstSecretStep).toBeGreaterThan(guardIndex);
    expect(install).toBeGreaterThan(guardIndex);
  });
});

describe('デプロイの前に CI の結果を確かめ、版を決める（verify-ci）', () => {
  const steps = verifyCi.steps ?? [];
  const verify = stepNamed(verifyCi, 'Verify required checks');

  it('タグと履歴を取り、ci と e2e が書き込めるキャッシュは読まない', () => {
    // 出す版と文面は、App の token を持つ release job にそのまま渡る
    const checkout = steps.find(({ uses }) => uses?.startsWith('actions/checkout@'));
    const mise = steps.find(({ uses }) => uses?.startsWith('jdx/mise-action@'));
    expect(checkout?.with).toEqual({ 'persist-credentials': false, 'fetch-depth': 0 });
    expect(String(mise?.with?.cache)).toBe('false');
    expect(steps.some(({ uses }) => uses?.startsWith('actions/cache@'))).toBe(false);
  });

  it('必須のチェックの名前は、ルールセットのファイル（main-ruleset.json）から読み、workflow に書き写さない', () => {
    // 書き写すと、ルールセットにチェックを足したときに、deploy だけが古い名前のまま確かめてしまう
    // 確かめ方は .github/scripts/verify-required-checks.sh に置き、shellcheck とテスト（verify-required-checks.test.ts）で見る
    expect(verify?.run).toBe('bash .github/scripts/verify-required-checks.sh docs/runbooks/main-ruleset.json');
  });
});

describe('Cloudflare の API トークン（ADR 0005 の DD4）', () => {
  it('Cloudflare の secret を読むのは deploy だけ', () => {
    // release は App の鍵だけを持ち、Cloudflare のトークンと同じ job に入れない（ADR 0012 の J2）
    const readers = Object.entries(workflow.jobs).filter(([, job]) =>
      secretsReadBy(job).some((name) => name?.startsWith('CLOUDFLARE_')),
    );
    expect(readers.map(([id]) => id)).toEqual(['deploy']);
  });

  it('PR ごとの CI（ci.yaml）は、Environment を使わず、どこからも secret を読まない', () => {
    // PR のブランチのコードが動くので、トークンを読めると、マージ前のコードで本番を書き換えられてしまう
    for (const job of Object.values(ciWorkflow.jobs)) {
      expect(job.environment).toBeUndefined();
    }
    // job の外（workflow の先頭の env）も見る。secrets.X のほか、secrets['X']・toJSON(secrets)・secrets: inherit でも
    // 読めるので、形を問わず secrets の語がないことを確かめる。コメントは YAML を読んだ時点で消える
    expect(/\bsecrets\b/.test(JSON.stringify(ciWorkflow))).toBe(false);
  });
});

describe('トークンを渡す step は wrangler だけを動かす（#355、所見 S-02）', () => {
  // トークンのある step で Vite のプラグインや依存のコードが動くと、依存の1つが汚れただけで Workers と D1 を操作できるトークンを取られる。
  // API の Worker は wrangler deploy の中で wrangler 自身の esbuild がバンドルするので、そこまでは受け入れる（operations.md）
  const steps = deploy.steps ?? [];
  const tokenSteps = steps.filter(readsCloudflareSecret);
  const firstTokenStep = steps.findIndex(readsCloudflareSecret);
  const build = stepNamed(deploy, 'Build web Worker');

  it('トークンを読む step は、決めた root のスクリプトを1つ呼び、トークンとアカウント ID だけを env で受け取る', () => {
    // action（uses:）も、2つ目のコマンドも足せない。足すとこのテストが落ちる
    expect(tokenSteps).toEqual(
      ALL.map((script) => ({
        name: expect.any(String),
        run: `pnpm run ${script}`,
        env: {
          CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
          CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
        },
      })),
    );
  });

  it.each(ALL)('%s は wrangler だけを動かし、vite・pnpm・ほかのコマンドを続けない', (script) => {
    const packageScript = resolveRootScript(script);
    expect(packageScript).toMatch(/^wrangler /);
    expect(packageScript).not.toMatch(/vite|pnpm|[;&|`$<>]/);
  });

  it('トークンを job と workflow の env に置かない（step の env にだけ置く）', () => {
    expect(deploy.env).toBeUndefined();
    expect(workflow.env).toBeUndefined();
  });

  it('画面のビルドは、トークンを持たない step で、pnpm install のあと、トークンを読む最初の step より前に動かす', () => {
    // env を書かないので、トークンも CLOUDFLARE_ENV（E2E のビルド）も届かない
    expect(build).toEqual({ name: 'Build web Worker', run: `pnpm run ${BUILD_WEB}` });
    const install = steps.findIndex(({ run }) => run?.startsWith('pnpm install'));
    const buildIndex = steps.indexOf(build ?? {});
    expect(install).toBeGreaterThanOrEqual(0);
    expect(buildIndex).toBeGreaterThan(install);
    expect(firstTokenStep).toBeGreaterThan(buildIndex);
  });

  it('ビルドと画面のデプロイのあいだで、ほかのビルドを動かさない（.wrangler/deploy/config.json を書き換えない）', () => {
    // E2E のビルドが挟まると、デプロイの転送先が zubakui-api-e2e に変わる（#341 のコメント、注意点 4）
    const deployWeb = steps.findIndex((step) => rootScriptsOf(step).includes(DEPLOY_WEB));
    const between = steps.slice(steps.indexOf(build ?? {}) + 1, deployWeb);
    // あいだはトークンを読む step だけにする。トークンを読む step は wrangler だけを動かす（上のテスト）
    expect(between.flatMap(rootScriptsOf)).toEqual([MIGRATE, DEPLOY_API]);
    expect(between.every(readsCloudflareSecret)).toBe(true);
  });
});

describe('E2E の D1（apps/api/wrangler.jsonc の env.e2e）', () => {
  it('E2E の env の D1 は、本番と別の名前にする（binding の DB で指せば、--env e2e に --remote を付けても本番の D1 に届かない）', () => {
    // E2E の D1 は手元だけで使い、リモートには作らない。名前が同じだと、--env e2e の --remote が本番の D1 を書き換える
    type D1 = { d1_databases?: { database_name: string }[] };
    const config = readJsonc('apps/api/wrangler.jsonc') as D1 & { env?: { e2e?: D1 } };
    const production = (config.d1_databases ?? []).map(({ database_name }) => database_name);
    const e2e = (config.env?.e2e?.d1_databases ?? []).map(({ database_name }) => database_name);
    expect(production).toEqual(['zubakui']);
    expect(e2e).toHaveLength(1);
    expect(e2e.filter((name) => production.includes(name))).toEqual([]);
  });
});
