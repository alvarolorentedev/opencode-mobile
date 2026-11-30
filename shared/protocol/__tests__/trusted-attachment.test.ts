import { describe, expect, it, vi } from 'vitest';

import { createTrustedAttachmentTransport } from '@/shared/protocol/opencode/client/trusted-attachment';
import { readSessionMedia, SessionMediaError } from '@/shared/protocol/opencode/media-service';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client/types';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client/types';

const fetchConnection = vi.hoisted(() => vi.fn(async (_input: string, _init?: RequestInit, _settings?: unknown) => new Response('ok')));
vi.mock('@/shared/protocol/opencode/client/fetch', () => ({ fetchConnection }));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const settings = {
  serverUrl: 'https://code.example.com/prefix',
  directory: '/repo',
  username: 'opencode',
  password: 'secret',
} as OpencodeConnectionSettings;

describe('trusted attachment transport', () => {
  it('attaches credentials only to the connected origin and rejects redirects', async () => {
    const transport = createTrustedAttachmentTransport(settings);

    await transport('https://code.example.com/prefix/files/a.png');

    expect(fetchConnection).toHaveBeenCalledOnce();
    const [url, init, passedSettings] = fetchConnection.mock.calls[0];
    expect(url).toBe('https://code.example.com/prefix/files/a.png');
    expect(init).toMatchObject({ redirect: 'error' });
    expect(new Headers(init?.headers).get('Authorization')).toMatch(/^Basic /);
    expect(passedSettings).toBe(settings);
  });

  it('leaves third-party hosts to the credential-free default transport', async () => {
    const transport = createTrustedAttachmentTransport(settings);
    fetchConnection.mockClear();

    await expect(transport('https://cdn.example.net/a.png')).rejects.toThrow('not the connected server');
    await expect(transport('https://code.example.com.evil.test/a.png')).rejects.toThrow('not the connected server');
    expect(fetchConnection).not.toHaveBeenCalled();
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
