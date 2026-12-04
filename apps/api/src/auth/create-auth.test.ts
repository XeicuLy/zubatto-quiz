import { env, exports } from 'cloudflare:workers';
import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDb } from '@/db';
import { account, hostAllowlist, session, user, verification } from '@/db/schema';

import { allowGithubUser, createTestAuth, insertGithubUser } from '../../test/auth/create-test-auth';
import {
  expectStoredByPolicy,
  mockGithub,
  openGithubCallback,
  sessionCookieOf,
  signInWithGithub,
  startGithubSignIn,
} from '../../test/auth/github-login';
import { createAuthOptions, HOST_NOT_ALLOWED } from './create-auth';

const db = createDb(env.DB);
const BASE_URL = env.BETTER_AUTH_URL;
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  await db.delete(user);
  await db.delete(hostAllowlist);
  await db.delete(verification);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const countSessions = async () => (await db.select({ n: count() }).from(session).get())?.n;
const countVerifications = async () => (await db.select({ n: count() }).from(verification).get())?.n;

describe('GitHub のログイン（S1・ADR 0003）', () => {
  it('許可リストの外の GitHub ユーザーは登録できず、user の行も残らない', async () => {
    mockGithub(2001);

    const { callback } = await signInWithGithub();

    expect(callback.status).toBe(302);
    const location = new URL(callback.headers.get('location')!, BASE_URL);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('error')).toBe(HOST_NOT_ALLOWED);
    expect(sessionCookieOf(callback)).toBeUndefined();
    expect(await db.select().from(user)).toEqual([]);
    expect(await countSessions()).toBe(0);
  });

  it('許可リストにある GitHub ユーザーは登録でき、GitHub の ID が account に入る', async () => {
    await allowGithubUser(db, '1001');
    mockGithub(1001);

    const { callback } = await signInWithGithub();

    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/host');
    expect(sessionCookieOf(callback)).toBeDefined();
    const accounts = await db.select().from(account);
    expect(accounts).toEqual([expect.objectContaining({ providerId: 'github', accountId: '1001' })]);
  });

  it('許可リストから外したホストは、次のログインで拒否される', async () => {
    await allowGithubUser(db, '1001');
    mockGithub(1001);
    await signInWithGithub();
    expect(await countSessions()).toBe(1);

    await db.delete(hostAllowlist).where(eq(hostAllowlist.githubUserId, '1001'));
    const { callback } = await signInWithGithub();

    const location = new URL(callback.headers.get('location')!, BASE_URL);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('error')).toBe(HOST_NOT_ALLOWED);
    expect(sessionCookieOf(callback)).toBeUndefined();
    expect(await countSessions()).toBe(1);
  });
});

describe('ホストの個人情報を保存しない（ADR 0016）', () => {
  /** user・account・session の行に、GitHub やブラウザから届いた本物の値が残っておらず、name が login になっていることを確かめる */
  async function expectNoPersonalData(githubUserId: number) {
    expect(await db.select({ name: user.name }).from(user)).toEqual([{ name: `user${githubUserId}` }]);
    await expectStoredByPolicy(db, githubUserId);
  }

  it('1回目のログインで、本物の email・本名・アバター・トークン・scope・IP・User-Agent を保存しない', async () => {
    await allowGithubUser(db, '1001');
    mockGithub(1001);

    const { callback } = await signInWithGithub();

    expect(sessionCookieOf(callback)).toBeDefined();
    await expectNoPersonalData(1001);
  });

  it('2回目のログインでも保存せず、GitHub の email が変わっても同じ user のまま', async () => {
    await allowGithubUser(db, '1001');
    mockGithub(1001);
    await signInWithGithub();
    const [first] = await db.select().from(user);
    vi.restoreAllMocks();

    mockGithub(1001, { email: 'changed@example.com' });
    const { callback } = await signInWithGithub();

    expect(sessionCookieOf(callback)).toBeDefined();
    expect(await countSessions()).toBe(2);
    expect(await db.select({ id: user.id }).from(user)).toEqual([{ id: first!.id }]);
    await expectNoPersonalData(1001);
  });

  it('別の GitHub ユーザーが同じ email を持っていても、別の user になる', async () => {
    await allowGithubUser(db, '1001');
    await allowGithubUser(db, '1002');
    mockGithub(1001, { email: 'shared@example.com' });
    await signInWithGithub();
    vi.restoreAllMocks();

    mockGithub(1002, { email: 'shared@example.com' });
    await signInWithGithub();

    const users = await db.select({ email: user.email }).from(user).orderBy(user.email);
    expect(users).toEqual([{ email: '1001@users.zubakui.invalid' }, { email: '1002@users.zubakui.invalid' }]);
  });

  it('GitHub に scope を求めない', async () => {
    mockGithub(1001);

    const { authorizationUrl } = await signInWithGithub();

    expect(authorizationUrl.searchParams.has('scope')).toBe(false);
  });

  it('scope の無いトークンで /user/emails が断られても、ログインできる', async () => {
    await allowGithubUser(db, '1001');
    mockGithub(1001, { emailsStatus: 403 });

    const { callback } = await signInWithGithub();

    expect(callback.headers.get('location')).toBe('/host');
    expect(sessionCookieOf(callback)).toBeDefined();
    await expectNoPersonalData(1001);
  });
});

describe('セッションの作成（databaseHooks の session.create.before）', () => {
  it('許可リストにあるホストにはセッションを作る', async () => {
    await insertGithubUser(db, { userId: 'alice', githubUserId: '1001' });
    await allowGithubUser(db, '1001');
    const { test } = await createTestAuth(env);

    const { session: created } = await test.login({ userId: 'alice' });

    expect(created.userId).toBe('alice');
  });

  it('許可リストから外したホストには、GitHub を通さない経路でもセッションを作らない', async () => {
    await insertGithubUser(db, { userId: 'alice', githubUserId: '1001' });
    const { test } = await createTestAuth(env);

    await expect(test.login({ userId: 'alice' })).rejects.toMatchObject({ body: { code: HOST_NOT_ALLOWED } });
    expect(await countSessions()).toBe(0);
  });
});

describe('ログインの有効期限（ADR 0003）', () => {
  it('セッションは7日で切れ、使っていれば1日ごとに延びる', async () => {
    await allowGithubUser(db, '1001');
    mockGithub(1001);
    const before = Date.now();

    await signInWithGithub();

    const [created] = await db.select().from(session);
    expect(created!.expiresAt.getTime() - before).toBeGreaterThanOrEqual(7 * DAY_MS - 1000);
    expect(created!.expiresAt.getTime() - before).toBeLessThanOrEqual(7 * DAY_MS + 60_000);
    // 延長の間隔は、時間を進めないと振る舞いで確かめられないので、設定の値で確かめる
    expect(createAuthOptions(env).session.updateAge).toBe(24 * 60 * 60);
  });
});

describe('Cookie の属性（ADR 0003）', () => {
  it('state の Cookie とログイン Cookie は HttpOnly・SameSite=Lax で、http の baseURL では Secure が付かない', async () => {
    await allowGithubUser(db, '1001');
    mockGithub(1001);

    const { signIn, callback } = await signInWithGithub();

    const cookies = [...signIn.headers.getSetCookie(), ...callback.headers.getSetCookie()];
    expect(cookies.map((cookie) => cookie.split('=')[0])).toEqual(
      expect.arrayContaining(['better-auth.oauth_state', 'better-auth.session_token']),
    );
    for (const cookie of cookies) {
      expect(cookie).toMatch(/;\s*HttpOnly/i);
      expect(cookie).toMatch(/;\s*SameSite=Lax/i);
      expect(cookie).not.toMatch(/;\s*Secure/i);
    }
  });
});

describe('Better Auth の設定を、実行環境の既定値に頼らず明示する（#350・ADR 0017）', () => {
  it('絞り込み・state の置き場所・エラーの戻り先・アカウントの連携を明示している', () => {
    // Better Auth の既定は、版を上げたときや NODE_ENV で黙って変わる。書いた値が消えたら、ここで落とす
    expect(createAuthOptions(env)).toMatchObject({
      rateLimit: { enabled: false },
      account: { storeStateStrategy: 'cookie', accountLinking: { enabled: false } },
      onAPIError: { errorURL: '/login' },
      advanced: { ipAddress: { disableIpTracking: true } },
    });
  });

  it('ログインを始めても、D1 に行が増えない', async () => {
    const { signIn } = await startGithubSignIn();

    expect(await countVerifications()).toBe(0);
    expect(await db.select().from(user)).toEqual([]);
    expect(await countSessions()).toBe(0);
    // state は D1 の代わりに、暗号化した Cookie に入る
    expect(signIn.headers.getSetCookie().map((cookie) => cookie.split('=')[0])).toContain('better-auth.oauth_state');
  });

  it('state の Cookie の無い戻りは、Better Auth のエラーの画面ではなく、ログイン画面へ戻す', async () => {
    const { state } = await startGithubSignIn();

    const callback = await openGithubCallback(state);

    expect(callback.status).toBe(302);
    const location = new URL(callback.headers.get('location')!, BASE_URL);
    expect(location.origin).toBe(BASE_URL);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('error')).toBe('state_mismatch');
    expect(sessionCookieOf(callback)).toBeUndefined();
  });

  it('/api/auth/error を開いても HTML を返さず、ログイン画面へ戻す', async () => {
    const response = await exports.default.fetch(`${BASE_URL}/api/auth/error?error=state_mismatch`, {
      redirect: 'manual',
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/login?error=state_mismatch');
  });
});
