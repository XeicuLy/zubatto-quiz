import { vi } from 'vitest';

// GitHub の API（api.github.com）への fetch を差し替え、呼ばれた URL とヘッダーを覚える。
// テストと、exports.default.fetch で呼んだ Worker は同じ isolate で動くので、globalThis.fetch を差し替えればルートの中にも効く

export interface GithubStub {
  /** 呼ばれた順の要求 */
  readonly requests: readonly Request[];
}

/** GitHub の GET /users/{username} の応答のうち、Worker が読む項目 */
export const githubUser = (id: number, login: string, type: 'User' | 'Organization' = 'User') =>
  Response.json({ id, login, type, name: null });

/** fetch を差し替える。respond が投げれば、通信の失敗になる。afterEach の vi.restoreAllMocks で元に戻す */
export function stubGithub(respond: (request: Request) => Response | Promise<Response>): GithubStub {
  const requests: Request[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return respond(request);
  });
  return { requests };
}

/** login ごとの GitHub のユーザー。表にない名前は GitHub と同じく 404 にする */
export const stubGithubUsers = (users: Record<string, { id: number; type?: 'User' | 'Organization' }>) =>
  stubGithub((request) => {
    const login = decodeURIComponent(new URL(request.url).pathname.replace(/^\/users\//, ''));
    const user = Object.hasOwn(users, login) ? users[login] : undefined;
    return user ? githubUser(user.id, login, user.type) : Response.json({ message: 'Not Found' }, { status: 404 });
  });
