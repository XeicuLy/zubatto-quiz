import { createAuthClient } from 'better-auth/client';

// 画面から Better Auth に触るのは、このファイルだけにする。Better Auth は TypeScript 専用なので、API を Go へ置き換えるとなくなる。
// ほかの場所はここの3つの関数だけを使うので、そのときはこのファイルの中身を直せば済む

// 画面と API は同じオリジンにあるので、baseURL を省く。location.origin の /api/auth が使われる
const authClient = createAuthClient({
  // Better Auth は作った時点の fetch をつかむので、呼ぶたびにグローバルの fetch を引く。
  // テストが差し替えた fetch（test/fake-api.ts）を通すため。本番の動きは変わらない
  fetchOptions: { customFetchImpl: (input, init) => fetch(input, init) },
});

export interface HostSession {
  name: string;
}

/** ログインしているホストを返す。ログインしていなければ null */
export async function fetchHostSession(): Promise<HostSession | null> {
  const { data, error } = await authClient.getSession();
  if (error) {
    throw new Error(`セッションを読めなかった（${error.status}）`);
  }
  return data ? { name: data.user.name } : null;
}

/** GitHub のログインを始め、移る先の GitHub の URL を返す。移るのは呼ぶ側で行う */
// Better Auth に移らせると、テストの jsdom で移れない。
// 許可リストにいなければ、Better Auth は errorCallbackURL に ?error=host_not_allowed を付けて戻す
export async function githubSignInUrl(): Promise<string> {
  const { data, error } = await authClient.signIn.social({
    provider: 'github',
    callbackURL: '/admin',
    errorCallbackURL: '/login',
    disableRedirect: true,
  });
  if (error || !data.url) {
    throw new Error(`ログインを始められなかった（${error?.status}）`);
  }
  return data.url;
}

export async function signOut(): Promise<void> {
  const { error } = await authClient.signOut();
  if (error) {
    throw new Error(`ログアウトできなかった（${error.status}）`);
  }
}
