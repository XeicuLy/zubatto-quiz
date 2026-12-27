import type { Host } from '@zubatto-quiz/protocol';
import { describe, expect, it } from 'vitest';

import { stubFakeApi } from '../../test/fake-api';
import { ApiError } from './errors';
import { removeHost } from './hosts';

const ADMIN: Host = { githubUserId: '1000', note: 'XeicuLy', isAdmin: true, createdAt: '2026-11-01T03:00:00.000Z' };

describe('removeHost', () => {
  it('ID を URL に入れるときは、経路を書き換えないよう符号にする', async () => {
    const api = stubFakeApi({ isAdmin: true, hosts: [ADMIN] });

    await expect(removeHost('../question-sets')).rejects.toEqual(new ApiError(404, 'not_found'));

    expect(api.received.at(-1)?.path).toBe('/api/admin/hosts/..%2Fquestion-sets');
  });
});
