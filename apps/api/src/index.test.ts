import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('GET /api/health', () => {
  it('200 と { ok: true } を返す', async () => {
    const response = await exports.default.fetch('https://example.com/api/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('/api/ の外の経路は 404 を返す', async () => {
    const response = await exports.default.fetch('https://example.com/health');

    expect(response.status).toBe(404);
  });
});
