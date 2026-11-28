import { describe, expect, it, vi } from 'vitest';

import { buildV2Client } from '@/shared/protocol/opencode/v2-client';

const h = vi.hoisted(() => ({ api: undefined as unknown, request: undefined as unknown }));
vi.mock('@opencode/client', () => ({ OpenCode: { make: () => h.api } }));
vi.mock('@/shared/protocol/opencode/client/fetch', () => ({
  getServerBase: () => ({ origin: 'http://test', pathPrefix: '' }),
  getRequestHeaders: () => ({}),
  createPrefixFetch: () => h.request,
}));

const settings = { serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never;

describe('v2 provider accounts', () => {
  it('maps stored credentials to sanitized accounts', async () => {
    h.api = {
      credential: {
        list: async () => [
          { id: 'c1', integrationID: 'openai', label: 'Work', active: true, value: { type: 'oauth', access: 'secret-access', refresh: 'secret-refresh' } },
          { id: 'c2', integrationID: 'openai', label: 'Personal', active: false, value: { type: 'key', key: 'secret-key' } },
        ],
      },
    };

    const accounts = await buildV2Client(settings).accounts!.list();

    expect(accounts).toEqual([
      { id: 'c1', providerId: 'openai', label: 'Work', method: 'oauth', active: true },
      { id: 'c2', providerId: 'openai', label: 'Personal', method: 'key', active: false },
    ]);
    expect(JSON.stringify(accounts)).not.toMatch(/secret-(?:access|refresh|key)/);
  });

  it('treats a missing credential endpoint as no accounts', async () => {
    h.api = {
      credential: {
        list: async () => {
          throw Object.assign(new Error('missing'), { status: 404 });
        },
      },
    };
    await expect(buildV2Client(settings).accounts!.list()).resolves.toEqual([]);
  });

  it('drops the response body from credential failures', async () => {
    h.api = {
      credential: {
        list: async () => {
          throw Object.assign(new Error('failed'), { status: 500, cause: { key: 'secret-key' } });
        },
      },
    };

    const error = await buildV2Client(settings).accounts!.list().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: 'Could not load provider accounts.', status: 500 });
    expect((error as Error & { cause?: unknown }).cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('secret-key');
  });
});

vi.mock('@/shared/contracts/server-url', () => ({ getServerBase: () => ({ origin: 'http://test', pathPrefix: '' }) }));
