import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createTrustedAttachmentTransport } from '@/shared/protocol/opencode/client/trusted-attachment';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client/types';
import { MAX_ATTACHMENT_BYTES, readAttachmentText } from '@/shared/platform/attachments';

const native = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('expo/fetch', () => ({ fetch: native.fetch }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));

const settings = {
  serverUrl: 'https://code.example.com/opencode/',
  directory: '/repo',
  username: 'opencode',
  password: 'secret',
} as OpencodeConnectionSettings;

function streamed(body: string, init?: ResponseInit) {
  const bytes = new TextEncoder().encode(body);
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(bytes); controller.close(); },
  }), init);
}

beforeEach(() => {
  native.fetch.mockReset();
});

describe('attachment transport', () => {
  it('streams third-party text through the native transport without credentials', async () => {
    native.fetch.mockResolvedValue(streamed('hello world'));
    const transport = createTrustedAttachmentTransport(settings);

    await expect(readAttachmentText({ uri: 'https://cdn.example.net/a.txt', mime: 'text/plain' }, { transport }))
      .resolves.toBe('hello world');

    expect(native.fetch).toHaveBeenCalledOnce();
    const [url, init] = native.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://cdn.example.net/a.txt');
    expect(new Headers(init.headers).get('authorization')).toBeNull();
    expect(init).not.toMatchObject({ redirect: 'error' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('streams authenticated server attachments with the connection credentials and redirect rejection', async () => {
    native.fetch.mockResolvedValue(streamed('secret body'));
    const transport = createTrustedAttachmentTransport(settings);

    await expect(readAttachmentText({ uri: 'https://code.example.com/opencode/api/file.txt', mime: 'text/plain' }, { transport }))
      .resolves.toBe('secret body');

    const [, init] = native.fetch.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('authorization')).toMatch(/^Basic /);
    expect(init.redirect).toBe('error');
  });

  it('keeps same-origin sibling paths on the credential-free streaming transport', async () => {
    native.fetch.mockResolvedValue(streamed('public'));
    const transport = createTrustedAttachmentTransport(settings);

    await expect(readAttachmentText({ uri: 'https://code.example.com/another-service/a.txt', mime: 'text/plain' }, { transport }))
      .resolves.toBe('public');

    const [, init] = native.fetch.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('authorization')).toBeNull();
    expect(init).not.toMatchObject({ redirect: 'error' });
  });

  it('rejects an oversized declared body before reading its stream', async () => {
    const cancel = vi.fn();
    native.fetch.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('ignored')); },
      cancel,
    }), { headers: { 'content-length': String(MAX_ATTACHMENT_BYTES + 1) } }));
    const transport = createTrustedAttachmentTransport(settings);

    await expect(readAttachmentText({ uri: 'https://cdn.example.net/large.txt', mime: 'text/plain' }, { transport }))
      .rejects.toThrow('10 MB');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('enforces the size limit incrementally when no content length is declared', async () => {
    const chunk = new Uint8Array(MAX_ATTACHMENT_BYTES);
    const cancel = vi.fn();
    native.fetch.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.enqueue(new Uint8Array([1]));
      },
      cancel,
    })));
    const transport = createTrustedAttachmentTransport(settings);

    await expect(readAttachmentText({ uri: 'https://cdn.example.net/large.txt', mime: 'text/plain' }, { transport }))
      .rejects.toThrow('10 MB');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('cancels the reader when the caller aborts a third-party read', async () => {
    const cancel = vi.fn();
    let pulls = 0;
    native.fetch.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(new TextEncoder().encode('partial'));
      },
      cancel,
    })));
    const transport = createTrustedAttachmentTransport(settings);
    const controller = new AbortController();

    const read = readAttachmentText({ uri: 'https://cdn.example.net/slow.txt', mime: 'text/plain' }, { transport, signal: controller.signal });
    await Promise.resolve();
    controller.abort();

    await expect(read).rejects.toThrow(/cancel/i);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('never lets a credential-free redirect response gain connection headers', async () => {
    native.fetch.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://code.example.com/opencode/secret' } }));
    const transport = createTrustedAttachmentTransport(settings);

    await transport('https://cdn.example.net/redirect');

    const [, init] = native.fetch.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('authorization')).toBeNull();
    expect(native.fetch.mock.calls).toHaveLength(1);
  });
});
