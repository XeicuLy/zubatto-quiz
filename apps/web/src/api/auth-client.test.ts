import { describe, expect, it } from 'vitest';

import { stubFakeApi } from '../../test/fake-api';
import { githubSignInUrl } from './auth-client';

describe('githubSignInUrl', () => {
  it('ログインのあとは /admin へ、拒否されたら /login へ戻るよう頼み、GitHub の URL を返す（ADR 0003）', async () => {
    const api = stubFakeApi({ hostName: null });

    const url = await githubSignInUrl();

    expect(url).toBe('https://github.com/login/oauth/authorize?state=test');
    expect(api.requestsTo('POST', '/api/auth/sign-in/social')).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ provider: 'github', callbackURL: '/admin', errorCallbackURL: '/login' }),
      }),
    ]);
  });
});
