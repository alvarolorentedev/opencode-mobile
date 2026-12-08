import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createTrustedAttachmentTransport, isTrustedAttachmentUrl } from '@/shared/protocol/opencode/client/trusted-attachment';
import { readSessionMedia, SessionMediaError } from '@/shared/protocol/opencode/media-service';
import type { OpencodeConnectionSettings, ScopedOpencodeClient } from '@/shared/protocol/opencode/client/types';

const fetchConnection = vi.hoisted(() => vi.fn(async (_input: string, _init?: RequestInit, _settings?: unknown) => new Response('ok')));
vi.mock('@/shared/protocol/opencode/client/fetch', () => ({ fetchConnection }));
vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const settings = {
  serverUrl: 'https://code.example.com/opencode/',
  directory: '/repo',
  username: 'opencode',
  password: 'secret',
} as OpencodeConnectionSettings;

beforeEach(() => { fetchConnection.mockClear(); });

describe('trusted attachment transport', () => {
  it('authenticates same-origin URLs inside the normalized base path and rejects redirects', async () => {
    const transport = createTrustedAttachmentTransport(settings);

    await transport('https://code.example.com/opencode/api/file');
    await transport('https://code.example.com/opencode/');

    expect(fetchConnection).toHaveBeenCalledTimes(2);
    for (const [url, init, passedSettings] of fetchConnection.mock.calls) {
      expect(url).toMatch(/^https:\/\/code\.example\.com\/opencode(?:\/|$)/);
      expect(init).toMatchObject({ redirect: 'error' });
      expect(new Headers(init?.headers).get('Authorization')).toMatch(/^Basic /);
      expect(passedSettings).toBe(settings);
    }
  });

  it('sends third-party URLs through the credential-free transport', async () => {
    const transport = createTrustedAttachmentTransport(settings);

    await expect(transport('https://cdn.example.net/a.png')).resolves.toBeInstanceOf(Response);
    await expect(transport('https://code.example.com.evil.test/a.png')).resolves.toBeInstanceOf(Response);

    expect(fetchConnection).toHaveBeenCalledTimes(2);
    for (const [url, init, passedSettings] of fetchConnection.mock.calls) {
      expect(passedSettings).toBeUndefined();
      expect(init).not.toHaveProperty('headers');
      expect(init).not.toMatchObject({ redirect: 'error' });
      expect(url).not.toContain('code.example.com/opencode');
    }
  });

  it('does not downgrade a trusted authentication failure', async () => {
    fetchConnection.mockRejectedValueOnce(Object.assign(new Error('unauthorized'), { status: 401 }));
    const transport = createTrustedAttachmentTransport(settings);

    await expect(transport('https://code.example.com/opencode/api/file')).rejects.toThrow('unauthorized');
    expect(fetchConnection).toHaveBeenCalledOnce();
  });

  it('rejects same-origin sibling paths and prefix collisions without credentials', async () => {
    const transport = createTrustedAttachmentTransport(settings);

    await transport('https://code.example.com/another-service/file');
    await transport('https://code.example.com/opencode-other/file');

    expect(fetchConnection).toHaveBeenCalledTimes(2);
    for (const [, init, passedSettings] of fetchConnection.mock.calls) {
      expect(passedSettings).toBeUndefined();
      expect(init).not.toHaveProperty('headers');
    }
  });

  it('normalizes trailing slashes and dot segments but rejects encoded traversal', () => {
    expect(isTrustedAttachmentUrl(settings, 'https://code.example.com/opencode/a/../b')).toBe(true);
    expect(isTrustedAttachmentUrl(settings, 'https://code.example.com/opencode/%2e%2e/another')).toBe(false);
    expect(isTrustedAttachmentUrl(settings, 'https://code.example.com/opencode%2f..%2fanother')).toBe(false);
    expect(isTrustedAttachmentUrl(settings, 'https://code.example.com/opencode%252f..%252fanother')).toBe(false);
    expect(isTrustedAttachmentUrl(settings, 'https://code.example.com/opencode%5canother')).toBe(false);
    expect(isTrustedAttachmentUrl(settings, 'https://code.example.com/opencode/%E0%A4%A')).toBe(false);
  });

  it('rejects malformed and non-HTTP URLs before any fetch', async () => {
    const transport = createTrustedAttachmentTransport(settings);

    for (const uri of ['not a url', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pass@code.example.com/opencode/a', 'https://code.example.com/opencode/%E0%A4%A']) {
      await expect(transport(uri)).rejects.toThrow('invalid');
    }
    expect(fetchConnection).not.toHaveBeenCalled();
  });

  it('treats a root-mounted server as origin-scoped', () => {
    const root = { ...settings, serverUrl: 'https://code.example.com/' } as OpencodeConnectionSettings;
    expect(isTrustedAttachmentUrl(root, 'https://code.example.com/api/file')).toBe(true);
    expect(isTrustedAttachmentUrl(root, 'https://code.example.com.evil.test/api/file')).toBe(false);
  });
});

describe('session media reads', () => {
  function client(get: (input: { hash: string }, options?: { signal?: AbortSignal }) => Promise<Uint8Array>) {
    return { api: { experimental: { media: { get } } } } as unknown as ScopedOpencodeClient;
  }

  it('reads the blob through the SDK with the caller signal', async () => {
    const signal = new AbortController().signal;
    const get = vi.fn(async () => new Uint8Array([1, 2, 3]));

    await expect(readSessionMedia(client(get), 'a'.repeat(64), signal)).resolves.toEqual(new Uint8Array([1, 2, 3]));
    expect(get).toHaveBeenCalledWith({ hash: 'a'.repeat(64) }, { signal });
  });

  it('distinguishes missing capability, expired blobs, auth and cancellation', async () => {
    const failure = (error: unknown, signal?: AbortSignal) => readSessionMedia(client(async () => { throw error; }), 'a'.repeat(64), signal)
      .catch((cause: unknown) => (cause as SessionMediaError).reason);

    expect(await readSessionMedia({ api: undefined } as ScopedOpencodeClient, 'a'.repeat(64)).catch((cause: unknown) => (cause as SessionMediaError).reason)).toBe('unavailable');
    expect(await failure(Object.assign(new Error('missing'), { status: 404 }))).toBe('expired');
    expect(await failure(Object.assign(new Error('nope'), { status: 401 }))).toBe('auth');
    expect(await failure(Object.assign(new Error('down'), { status: 503 }))).toBe('unavailable');
    expect(await failure(new Error('boom'))).toBe('failed');
    const controller = new AbortController();
    controller.abort();
    expect(await failure(new Error('OpenCode read canceled.'), controller.signal)).toBe('cancelled');
  });
});
