import { base64 } from '@scure/base';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestInbox } from '../../../tests/helpers/prompt-inbox';
import { attachmentKind, attachmentThumbnailUri, dataUrlBytes, isMediaReference, MAX_MEDIA_REFERENCE_BYTES, pickedAttachment, prepareAttachmentFile, openAttachmentExternally, readAttachmentText, validateAttachmentUri } from '@/shared/platform/attachments';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import { parseChatPreferences } from '@/shared/storage/persisted-preferences';
import { toFileDetail, toMessageRecord } from '@/shared/protocol/opencode/v2/mappers';
import { handleProviderEvent } from '@/shared/protocol/opencode/event-dispatch';
import { toTranscriptEntry } from '@/shared/presentation/format';
import { isTranscriptDisplayMessage } from '@/shared/presentation/transcript';

const identity = { connectionId: 'test', connectionScope: 'scope', authRevision: 0 };

const native = vi.hoisted(() => ({ OS: 'ios', files: new Map<string, Uint8Array>(), shared: vi.fn(), released: vi.fn() }));
const decodeSpy = vi.spyOn(base64, 'decode');
vi.mock('expo/fetch', () => ({ fetch: (...args: any[]) => (globalThis.fetch as any)(...args) }));
vi.mock('expo-crypto', () => ({ getRandomBytes: (count: number) => new Uint8Array(count) }));
vi.mock('@/shared/protocol/opencode/client/types', () => ({ defaultConnectionSettings: { serverUrl: 'http://localhost' } }));
vi.mock('react-native', () => ({ Platform: native }));
vi.mock('@/shared/i18n/index', () => ({ getFormatLocale: () => 'en' }));
vi.mock('@/shared/contracts/cloud-link', () => ({ parseConnectMetadata: () => undefined }));
vi.mock('@/shared/protocol/opencode/client', () => ({ getServerBase: () => ({ origin: 'http://test', pathPrefix: '' }) }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: native.shared }));
vi.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    uri: string;
    constructor(...parts: string[]) { this.uri = parts.join('/'); }
    create() { native.files.set(this.uri, new Uint8Array()); }
    write(bytes: Uint8Array) { native.files.set(this.uri, bytes); }
    get exists() { return native.files.has(this.uri); }
    get size() { return native.files.get(this.uri)?.length ?? 0; }
    async text() { return new TextDecoder().decode(native.files.get(this.uri)); }
    delete() { native.files.delete(this.uri); native.released(this.uri); }
  },
}));

const textAttachment = { uri: 'data:text/plain;base64,aGVsbG8=', mime: 'text/plain', filename: 'notes.txt' };
const pending = (id = 'm1') => ({ id, sessionId: 's', text: 'change this', createdAt: 1, attachments: [textAttachment], delivery: 'steer', state: 'waiting' });
const records = (id = 'm1') => [{ info: { id, role: 'user', time: { created: 1 } }, parts: [] }];

describe('feed attachments', () => {
  beforeEach(() => { native.OS = 'ios'; native.files.clear(); vi.clearAllMocks(); });

  it('preserves picker data URLs and releases unused web blob URLs', () => {
    native.OS = 'web';
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    expect(pickedAttachment({ uri: 'blob:unused', base64: textAttachment.uri, name: 'notes.txt', mimeType: 'text/plain' })).toEqual(textAttachment);
    expect(revoke).toHaveBeenCalledWith('blob:unused');
    expect(pickedAttachment({ uri: 'file:///notes', base64: 'aGVsbG8=', name: 'notes.txt', mimeType: 'text/plain' }).uri).toBe(textAttachment.uri);
    revoke.mockRestore();
  });

  it('preserves picker metadata without inventing missing dimensions', () => {
    expect(pickedAttachment({ uri: 'file:///photo', name: 'photo.jpg', mimeType: 'image/jpeg', size: 2048, width: 4032, height: 3024 }))
      .toEqual({ uri: 'file:///photo', mime: 'image/jpeg', filename: 'photo.jpg', bytes: 2048, width: 4032, height: 3024 });
    expect(pickedAttachment({ uri: 'file:///unknown', name: 'unknown.bin' }))
      .toEqual({ uri: 'file:///unknown', mime: 'application/octet-stream', filename: 'unknown.bin' });
  });

  it('reads UTF-8 text and rejects malformed or oversized content', async () => {
    expect(await readAttachmentText(textAttachment)).toBe('hello');
    expect(new TextDecoder().decode(dataUrlBytes('data:text/plain;base64,aGVs\nbG8=\n'))).toBe('hello');
    expect(await readAttachmentText({ uri: `data:text/plain;base64,${Buffer.from('こんにちは').toString('base64')}` })).toBe('こんにちは');
    expect(new TextDecoder().decode(dataUrlBytes('data:text/plain,hello%20world'))).toBe('hello world');
    await expect(readAttachmentText({ uri: 'javascript:alert(1)' })).rejects.toThrow('unavailable');
    expect(() => dataUrlBytes('data:text/plain;base64,%%%')).toThrow();
    expect(() => dataUrlBytes(`data:text/plain,${'a'.repeat(10 * 1024 * 1024 + 1)}`)).toThrow('10 MB');
  });

  it('materializes native data files and cleans up even when external opening fails', async () => {
    const file = await prepareAttachmentFile(textAttachment);
    expect(native.files.get(file.uri)).toEqual(new TextEncoder().encode('hello'));
    file.release();
    expect(native.files.size).toBe(0);
    native.shared.mockRejectedValueOnce(new Error('viewer failed'));
    await expect(openAttachmentExternally(textAttachment)).rejects.toThrow('viewer failed');
    expect(native.files.size).toBe(0);
    const local = await prepareAttachmentFile({ uri: 'file:///original.txt' });
    local.release();
    expect(native.released).not.toHaveBeenCalledWith('file:///original.txt');
  });

  it('rejects declared oversize before reading and caps unknown streams without writing a temporary file', async () => {
    const remote = { uri: 'https://server/large.txt', mime: 'text/plain', filename: 'large.txt' };
    const read = vi.fn(), cancel = vi.fn();
    const transport = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, headers: new Headers({ 'content-length': String(10 * 1024 * 1024 + 1) }),
      body: { getReader: () => ({ read, cancel: async () => cancel(), releaseLock() {} }) } } as any);
    try {
      await expect(readAttachmentText(remote)).rejects.toThrow('10 MB'); expect(read).not.toHaveBeenCalled(); expect(cancel).toHaveBeenCalledOnce();
      transport.mockResolvedValue({ ok: true, headers: new Headers(), body: { getReader: () => ({ read,
        cancel: async () => cancel(), releaseLock() {} }) } } as any);
      read.mockResolvedValueOnce({ value: new Uint8Array(10 * 1024 * 1024), done: false })
        .mockResolvedValueOnce({ value: new Uint8Array(1), done: false });
      await expect(prepareAttachmentFile(remote)).rejects.toThrow('10 MB'); expect(read).toHaveBeenCalledTimes(2);
      expect(native.files.size).toBe(0);
    } finally { transport.mockRestore(); }
  });

  it('rejects oversized encoded data before base64 decoding and stops a canceled preview read', async () => {
    expect(() => dataUrlBytes(`data:text/plain;base64,${'A'.repeat(Math.ceil((10 * 1024 * 1024 + 1) / 3) * 4)}`)).toThrow('10 MB');
    expect(() => dataUrlBytes(`data:text/plain;base64,${'A'.repeat(Math.ceil((10 * 1024 * 1024 + 1) / 3) * 4 - 1)}`)).toThrow('10 MB');
    expect(decodeSpy).not.toHaveBeenCalled();
    const controller = new AbortController(); controller.abort();
    const transport = vi.spyOn(globalThis, 'fetch');
    try { await expect(readAttachmentText({ uri: 'https://server/file' }, { signal: controller.signal })).rejects.toThrow('canceled'); expect(transport).not.toHaveBeenCalled(); }
    finally { transport.mockRestore(); }
    native.files.set('file:///too-big', new Uint8Array(10 * 1024 * 1024 + 1));
    await expect(prepareAttachmentFile({ uri: 'file:///too-big' })).rejects.toThrow('10 MB');
    expect(native.files.has('file:///too-big')).toBe(true);
  });

  it('normalizes both user and tool attachments without dropping media-only messages or metadata', () => {
    const file = { name: 'result.png', mime: 'image/png', data: 'aGVsbG8=', source: { type: 'file', uri: 'file:///server/path' }, bytes: 5, width: 640, height: 480 };
    expect(toFileDetail(file).url).toBe('data:image/png;base64,aGVsbG8=');
    expect(toFileDetail(file)).toMatchObject({ bytes: 5, width: 640, height: 480 });
    expect(toFileDetail({ name: 'unknown', mime: 'image/png', uri: 'media:abc' })).not.toHaveProperty('bytes');
    expect(toFileDetail({ bytes: -1, width: 0, height: 1.5 })).not.toMatchObject({ bytes: expect.any(Number), width: expect.any(Number), height: expect.any(Number) });
    expect(attachmentKind({ uri: '', mime: 'audio/wav' })).toBe('audio');
    expect(attachmentKind({ uri: '', mime: 'video/mp4', filename: 'clip.mp4' })).toBe('video');
    expect(attachmentKind({ uri: '', filename: 'clip.mp4' })).toBe('video');
    expect(attachmentKind({ uri: '', filename: 'notes.md' })).toBe('text');
    expect(attachmentKind({ uri: '', mime: 'application/pdf' })).toBe('document');
    const mapped = toMessageRecord({ id: 'm', type: 'user', time: { created: 1 }, text: '', files: [file] } as never, 's');
    const entry = toTranscriptEntry(mapped as never);
    expect(entry.details[0]).toMatchObject({ kind: 'file', uri: 'data:image/png;base64,aGVsbG8=', mime: 'image/png', filename: 'result.png', bytes: 5, width: 640, height: 480 });
    const assistant = toTranscriptEntry({ info: { id: 'a', role: 'assistant', time: { created: 1 } }, parts: [{ type: 'tool', tool: 'capture', state: { status: 'completed', output: '', attachments: [{ type: 'file', url: 'data:image/png;base64,aGVsbG8=', mime: 'image/png', filename: 'result.png' }] } }] } as never);
    expect(isTranscriptDisplayMessage(assistant)).toBe(true);
    expect(assistant.details[1]).toMatchObject({ uri: 'data:image/png;base64,aGVsbG8=' });
  });

  it('validates the delivery setting and refreshes the inbox for every inbox event', () => {
    expect(defaultChatPreferences.promptDelivery).toBe('steer');
    expect(parseChatPreferences('{"promptDelivery":"queue"}').promptDelivery).toBe('queue');
    expect(parseChatPreferences('{"promptDelivery":"invalid"}').promptDelivery).toBeUndefined();
    for (const type of ['enqueued', 'delivered', 'cancelled', 'delivery.changed']) {
      const scheduleSessionRefresh = vi.fn();
      handleProviderEvent({ id: 'event', type: `session.inbox.${type}`, data: { sessionID: 's' } } as never, { scheduleSessionRefresh } as never);
      expect(scheduleSessionRefresh).toHaveBeenCalledWith('s', {
        inboxOnly: true,
        ...(type === 'delivered' ? { delivered: true } : {}),
      });
    }
  });
});

describe('provider-owned prompt inbox', () => {
  async function mount(client: any, readMessages = vi.fn(async () => [] as any[]), options: { online?: boolean; connected?: boolean; readMedia?: (hash: string, signal?: AbortSignal) => Promise<Uint8Array> } = {}) {
    client.__opencode = { contract: client.promptInbox ? 'v2' : 'v1', directory: '/test-workspace' };
    if (client.promptInbox) {
      client.promptInbox.prepare ??= vi.fn(async () => undefined);
      client.promptInbox.cancel ??= vi.fn(async () => undefined);
    }
    return createTestInbox().configure({
      identity, client, scope: 'test-workspace', isCurrentClient: (candidate) => candidate === client,
      readMessages, ...(options.readMedia ? { readMedia: options.readMedia } : {}),
      connected: options.connected ?? true, online: options.online ?? true,
    });
  }

  it('pins submissions, keeps confirmed inbox state on failure, and removes delivered duplicates', async () => {
    const admission = Promise.withResolvers<unknown>();
    const client = { promptInbox: { submit: vi.fn(() => admission.promise), list: vi.fn(async () => [pending()]) } };
    const read = vi.fn(async () => [] as any[]);
    const runtime = await mount(client, read);
    const sending = runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'change this' }] }, 'queue');
    expect(runtime.value.pendingPromptsBySession.s[0]).toMatchObject({ state: 'sending', delivery: 'queue' });
    admission.resolve(pending());
    await expect(sending).resolves.toBe('accepted');
    expect(runtime.value.pendingPromptsBySession.s[0].id).toBe('m1');
    client.promptInbox.list.mockRejectedValueOnce(new Error('offline'));
    await runtime.value.refreshMessages('s');
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(1);
    read.mockResolvedValue(records());
    await runtime.value.refreshMessages('s');
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(0);
  });

  it('prevents a stale refresh from dropping a newly admitted prompt', async () => {
    const gate = Promise.withResolvers<unknown>();
    const client = { promptInbox: { submit: async () => pending(), list: () => gate.promise } };
    const runtime = await mount(client);
    const refresh = runtime.value.refreshMessages('s');
    await runtime.value.submitPrompt({ sessionID: 's', parts: [] }, 'steer');
    gate.resolve([]); await refresh;
    expect(runtime.value.pendingPromptsBySession.s[0].id).toBe('m1');
  });

  it('recovers server-side pending prompts, respects cancellation, and isolates clients', async () => {
    const client = { promptInbox: { list: vi.fn(async () => [pending('m2'), pending('m1')]) } };
    const runtime = await mount(client);
    await runtime.value.refreshMessages('s');
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(2);
    client.promptInbox.list.mockResolvedValueOnce([]);
    await runtime.value.refreshMessages('s');
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(0);
    const other = { __opencode: { contract: 'v2', directory: '/other-workspace' }, promptInbox: { list: async () => [pending()] } };
    runtime.update({ client: other as never, scope: 'other-workspace', isCurrentClient: (candidate: any) => candidate === other });
    expect(runtime.value.pendingPromptsBySession).toEqual({});
  });

  it('cancels a waiting prompt and removes it from the local stack', async () => {
    const client = { promptInbox: { list: vi.fn(async () => [pending('m1')]), cancel: vi.fn(async () => undefined) } };
    const runtime = await mount(client);
    await runtime.value.refreshMessages('s');
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(1);
    const staleInbox = Promise.withResolvers<unknown>();
    client.promptInbox.list.mockImplementationOnce(async () => {
      await staleInbox.promise;
      return [pending('m1')];
    });
    const staleRefresh = runtime.value.refreshMessages('s');
    await runtime.value.cancelPrompt('s', 'm1');
    expect(client.promptInbox.cancel).toHaveBeenCalledWith('s', 'm1');
    staleInbox.resolve(undefined);
    await staleRefresh;
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(0);
  });

  it('copies stored media before a recoverable cancellation deletes its last blob reference', async () => {
    const hash = 'a'.repeat(64);
    const media = { uri: `media:${hash}`, mime: 'image/png', filename: 'chart.png', bytes: 5 };
    const blobs = new Map([[hash, new Uint8Array([1, 2, 3, 4, 5])]]);
    const serverPrompt = { ...pending('m1'), attachments: [media] };
    const readMedia = vi.fn(async (value: string) => {
      const bytes = blobs.get(value);
      if (!bytes) throw new Error('missing blob');
      return bytes;
    });
    const client = { promptInbox: {
      list: vi.fn(async () => [serverPrompt]),
      cancel: vi.fn(async () => { blobs.delete(hash); }),
    } };
    const runtime = await mount(client, undefined, { readMedia });
    await runtime.value.refreshMessages('s');

    const restored = await runtime.value.cancelPrompt('s', 'm1', { preserveMedia: true });

    const file = restored?.parts.find((part) => part.type === 'file');
    expect(readMedia).toHaveBeenCalledWith(hash, undefined);
    expect(file).toMatchObject({ type: 'file', mime: 'image/png', filename: 'chart.png' });
    expect(file?.type === 'file' && file.url).toMatch(/^data:image\/png;base64,/);
    expect(blobs.size).toBe(0);
    if (file?.type === 'file') expect(await readAttachmentText({ uri: file.url, mime: file.mime })).toBe('\x01\x02\x03\x04\x05');
  });

  it('does not cancel when stored media cannot be preserved', async () => {
    const hash = 'b'.repeat(64);
    const media = { uri: `media:${hash}`, mime: 'image/png', filename: 'chart.png' };
    const client = { promptInbox: {
      list: vi.fn(async () => [{ ...pending('m1'), attachments: [media] }]),
      cancel: vi.fn(async () => undefined),
    } };
    const runtime = await mount(client, undefined, { readMedia: async () => { throw new Error('media unavailable'); } });
    await runtime.value.refreshMessages('s');

    await expect(runtime.value.cancelPrompt('s', 'm1', { preserveMedia: true })).rejects.toThrow('media unavailable');
    expect(client.promptInbox.cancel).not.toHaveBeenCalled();
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(1);
  });

  it('rejects oversized stored media before retrieval and keeps the prompt intact', async () => {
    const hash = 'c'.repeat(64);
    const media = { uri: `media:${hash}`, mime: 'image/png', filename: 'huge.png', bytes: MAX_MEDIA_REFERENCE_BYTES + 1 };
    const readMedia = vi.fn(async () => new Uint8Array([1]));
    const client = { promptInbox: {
      list: vi.fn(async () => [{ ...pending('m1'), attachments: [media] }]),
      cancel: vi.fn(async () => undefined),
    } };
    const runtime = await mount(client, undefined, { readMedia });
    await runtime.value.refreshMessages('s');

    await expect(runtime.value.cancelPrompt('s', 'm1', { preserveMedia: true })).rejects.toThrow('preview limit');
    expect(readMedia).not.toHaveBeenCalled();
    expect(client.promptInbox.cancel).not.toHaveBeenCalled();
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(1);
  });

  it('does not read media for an ordinary destructive cancellation', async () => {
    const hash = 'd'.repeat(64);
    const media = { uri: `media:${hash}`, mime: 'image/png', filename: 'chart.png' };
    const readMedia = vi.fn(async () => new Uint8Array([1]));
    const client = { promptInbox: {
      list: vi.fn(async () => [{ ...pending('m1'), attachments: [media] }]),
      cancel: vi.fn(async () => undefined),
    } };
    const runtime = await mount(client, undefined, { readMedia });
    await runtime.value.refreshMessages('s');

    const restored = await runtime.value.cancelPrompt('s', 'm1');

    expect(readMedia).not.toHaveBeenCalled();
    expect(client.promptInbox.cancel).toHaveBeenCalledWith('s', 'm1');
    expect(restored?.parts.find((part) => part.type === 'file')).toMatchObject({ url: media.uri });
  });

  it('preserves a locally retained prompt that still contains stored media refs', async () => {
    const hash = 'e'.repeat(64);
    const media = { uri: `media:${hash}`, mime: 'image/png', filename: 'chart.png' };
    const readMedia = vi.fn(async () => new Uint8Array([9, 8, 7]));
    const client = { promptInbox: {
      list: vi.fn(async () => []),
      submit: vi.fn(async () => { throw new Error('network down'); }),
      cancel: vi.fn(async () => undefined),
    } };
    const runtime = await mount(client, undefined, { readMedia });
    await expect(runtime.value.submitPrompt({ id: 'local1', sessionID: 's', parts: [{ type: 'file', url: media.uri, mime: media.mime, filename: media.filename }] }, 'queue')).resolves.toBe('uncertain');
    expect(runtime.value.pendingPromptsBySession.s[0]).toMatchObject({ state: 'uncertain' });

    const restored = await runtime.value.cancelPrompt('s', 'local1', { preserveMedia: true });

    expect(readMedia).toHaveBeenCalledWith(hash, undefined);
    expect(restored?.parts.find((part) => part.type === 'file')).toMatchObject({ mime: 'image/png', filename: 'chart.png' });
    expect(restored?.parts.find((part) => part.type === 'file')?.url).toMatch(/^data:image\/png;base64,/);
  });

  it('keeps locally retained inline attachments without reading the server', async () => {
    const readMedia = vi.fn(async () => new Uint8Array([1]));
    const client = { promptInbox: {
      list: vi.fn(async () => []),
      submit: vi.fn(async () => { throw new Error('network down'); }),
      cancel: vi.fn(async () => undefined),
    } };
    const runtime = await mount(client, undefined, { readMedia });
    await runtime.value.submitPrompt({ id: 'local2', sessionID: 's', parts: [{ type: 'file', url: textAttachment.uri, mime: 'text/plain', filename: 'notes.txt' }] }, 'queue');

    const restored = await runtime.value.cancelPrompt('s', 'local2', { preserveMedia: true });

    expect(readMedia).not.toHaveBeenCalled();
    expect(restored?.parts.find((part) => part.type === 'file')).toMatchObject({ url: textAttachment.uri });
  });

  it('does not restore content when another client delivers the prompt first', async () => {
    const hash = 'f'.repeat(64);
    const media = { uri: `media:${hash}`, mime: 'image/png', filename: 'chart.png' };
    const client = { promptInbox: {
      list: vi.fn(async () => [{ ...pending('m1'), attachments: [media] }]),
      cancel: vi.fn(async () => { throw Object.assign(new Error('already delivered'), { status: 409 }); }),
    } };
    const runtime = await mount(client, undefined, { readMedia: async () => new Uint8Array([1, 2]) });
    await runtime.value.refreshMessages('s');

    await expect(runtime.value.cancelPrompt('s', 'm1', { preserveMedia: true })).rejects.toThrow('already delivered');
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(1);
  });

  it('leaves the prompt untouched when the connection changes during media preservation', async () => {
    const hash = '1'.repeat(64);
    const media = { uri: `media:${hash}`, mime: 'image/png', filename: 'chart.png' };
    const preserving = Promise.withResolvers<Uint8Array>();
    const client = { promptInbox: {
      list: vi.fn(async () => [{ ...pending('m1'), attachments: [media] }]),
      cancel: vi.fn(async () => undefined),
    } };
    const other = { __opencode: { contract: 'v2', directory: '/other-workspace' }, promptInbox: { list: async () => [] } };
    const runtime = await mount(client, undefined, { readMedia: () => preserving.promise });
    await runtime.value.refreshMessages('s');

    const cancel = runtime.value.cancelPrompt('s', 'm1', { preserveMedia: true });
    runtime.update({ client: other as never, scope: 'other-workspace', isCurrentClient: (candidate: any) => candidate === other });
    preserving.resolve(new Uint8Array([1, 2]));

    await expect(cancel).resolves.toBeUndefined();
    expect(client.promptInbox.cancel).not.toHaveBeenCalled();
  });

  it('exposes pending synthetic notices and drops them once delivered', async () => {
    const notice = { id: 'n1', sessionId: 's', createdAt: 1, text: 'No workflows found in .opencode/workflows.' };
    const client = { promptInbox: { list: async () => [], listNotices: vi.fn(async () => [notice]) } };
    let messages: any[] = [];
    const runtime = await mount(client, vi.fn(async () => messages));
    await runtime.value.refreshMessages('s');
    expect(runtime.value.pendingNoticesBySession.s).toEqual([notice]);

    messages = [{ info: { id: 'n1', role: 'assistant', sessionID: 's', time: { created: 1 }, providerID: '', modelID: '', synthetic: true }, parts: [] }];
    await runtime.value.refreshMessages('s');
    expect(runtime.value.pendingNoticesBySession.s).toEqual([]);
  });

  it('removes failed submissions and preserves V1 sending behavior', async () => {
    const runtime = await mount({ promptInbox: { submit: async () => { throw Object.assign(new Error('rejected'), { status: 400 }); } } });
    await expect(runtime.value.submitPrompt({ sessionID: 's', parts: [] }, 'steer')).rejects.toThrow('rejected');
    expect(runtime.value.pendingPromptsBySession.s ?? []).toHaveLength(0);
    const promptAsync = vi.fn();
    const v1 = await mount({ compatibility: { session: { promptAsync } } });
    await v1.value.submitPrompt({ sessionID: 's', parts: [] }, 'queue');
    expect(promptAsync).toHaveBeenCalledWith({ sessionID: 's', parts: [] });
    expect(v1.value.pendingPromptsBySession).toEqual({});
  });

  it('queues an offline submission and admits it once after connectivity returns', async () => {
    const client = {
      promptInbox: {
        submit: vi.fn()
          .mockResolvedValueOnce(pending('m-offline')),
        list: vi.fn(async () => []),
      },
    };
    const old = [{ info: { id: 'old', role: 'user' }, parts: [{ type: 'text', text: 'Old queued text in this chat' }] }];
    const runtime = await mount(client, vi.fn(async () => old), { online: false });
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'queued text' }] }, 'steer');
    expect(client.promptInbox.submit).not.toHaveBeenCalled();
    expect(runtime.value.pendingPromptsBySession.s[0]).toMatchObject({ state: 'queued', text: 'queued text' });

    runtime.update({ online: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(client.promptInbox.submit).toHaveBeenCalledOnce();
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(1);
    expect(runtime.value.pendingPromptsBySession.s[0]).toMatchObject({ id: 'm-offline', state: 'waiting' });
  });

  it('skips a dismissed queue entry while a previous admission is in progress', async () => {
    const first = Promise.withResolvers<unknown>();
    const client = { promptInbox: { submit: vi.fn(() => first.promise) } };
    const runtime = await mount(client, undefined, { online: false });
    const input = { sessionID: 's', parts: [{ type: 'text' as const, text: 'queued' }] };
    await runtime.value.submitPrompt(input, 'steer');
    await runtime.value.submitPrompt(input, 'steer');
    const [, second] = runtime.value.pendingPromptsBySession.s;
    runtime.update({ online: true });
    await runtime.value.cancelPrompt('s', second.id);
    first.resolve(pending('admitted'));
    await Promise.resolve();
    await Promise.resolve();
    expect(client.promptInbox.submit).toHaveBeenCalledOnce();
    expect(runtime.value.pendingPromptsBySession.s.map((prompt: { id: string }) => prompt.id)).toEqual(['admitted']);
  });

  it('queues a prompt when preparation fails before admission', async () => {
    vi.useFakeTimers();
    try {
      const prepare = vi.fn()
        .mockRejectedValueOnce(new Error('Failed to fetch'))
        .mockRejectedValueOnce(new Error('Failed to fetch'))
        .mockResolvedValueOnce(undefined);
      const submit = vi.fn().mockResolvedValueOnce(pending('admitted'));
      const runtime = await mount({ promptInbox: { prepare, submit } }, undefined, { connected: false });
      await runtime.value.submitPrompt({ sessionID: 's', parts: [] }, 'steer');
      expect(runtime.value.pendingPromptsBySession.s[0].state).toBe('queued');

      runtime.update({ connected: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(runtime.value.pendingPromptsBySession.s[0].state).toBe('queued');
      await vi.advanceTimersByTimeAsync(3_000);
      expect(prepare).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(runtime.value.pendingPromptsBySession.s[0].id).toBe('admitted');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an ambiguous send visible across reconnects without replaying it', async () => {
    const client = { promptInbox: { submit: vi.fn().mockRejectedValue(new Error('Failed to fetch')), list: async () => [] } };
    const runtime = await mount(client);
    await expect(runtime.value.submitPrompt({ sessionID: 's', parts: [] }, 'steer')).resolves.toBe('uncertain');
    runtime.update({ online: false });
    runtime.update({ online: true });
    await runtime.value.refreshMessages('s');
    await Promise.resolve();
    await Promise.resolve();
    expect(client.promptInbox.submit).toHaveBeenCalledOnce();
    expect(runtime.value.pendingPromptsBySession.s[0].state).toBe('uncertain');
  });

  it('keeps a rejected queued prompt with its input for recovery', async () => {
    const client = { promptInbox: { submit: async () => { throw Object.assign(new Error('Rejected prompt'), { status: 400 }); } } };
    const runtime = await mount(client, undefined, { online: false });
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'keep me' }] }, 'steer');
    runtime.update({ online: true });
    await expect.poll(() => runtime.value.pendingPromptsBySession.s[0]?.state).toBe('rejected');
    expect(runtime.value.pendingPromptsBySession.s[0]).toMatchObject({ text: 'keep me', error: 'Rejected prompt' });
  });

  it('cancels an in-flight prompt without resurrecting a late admission', async () => {
    const admission = Promise.withResolvers<unknown>();
    const submit = vi.fn(() => admission.promise);
    const cancel = vi.fn(async () => undefined);
    const runtime = await mount({ promptInbox: { submit, cancel } });
    const sending = runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'cancel me' }] }, 'steer');
    await expect.poll(() => submit).toHaveBeenCalledOnce();
    const id = runtime.value.pendingPromptsBySession.s[0].id;
    runtime.value.cancelLocalPrompt('s', id);
    admission.resolve(pending(id));
    await sending;
    await expect.poll(() => cancel).toHaveBeenCalledWith('s', id);
    expect(runtime.value.pendingPromptsBySession.s).toEqual([]);
  });

  it('adopts a different server ID without replaying the submission', async () => {
    const submit = vi.fn(async () => pending('server-id'));
    const runtime = await mount({ promptInbox: { submit } });
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'hello' }] }, 'steer');
    expect(submit).toHaveBeenCalledOnce();
    expect(runtime.value.pendingPromptsBySession.s).toHaveLength(1);
    expect(runtime.value.pendingPromptsBySession.s[0].id).toBe('server-id');
  });

  it('keeps FIFO when the first queued prompt is blocked', async () => {
    const prepare = vi.fn(async (input: { parts: { text?: string }[] }) => {
      if (input.parts[0]?.text === 'one') throw new Error('Failed to fetch');
    });
    const submit = vi.fn(async () => pending('admitted'));
    const runtime = await mount({ promptInbox: { prepare, submit } }, undefined, { online: false });
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'one' }] }, 'steer');
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'two' }] }, 'steer');

    runtime.update({ online: true });
    await expect.poll(() => prepare).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(runtime.value.pendingPromptsBySession.s.map(({ state }) => state)).toEqual(['queued', 'queued']);
  });


  it('treats an aborted admission as uncertain instead of a user cancellation', async () => {
    const submit = vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError'));
    const runtime = await mount({ promptInbox: { submit } });
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'abort me' }] }, 'steer');
    expect(runtime.value.pendingPromptsBySession.s[0]).toMatchObject({ state: 'uncertain', text: 'abort me' });
    runtime.update({ online: false });
    runtime.update({ online: true });
    await runtime.value.refreshMessages('s');
    expect(submit).toHaveBeenCalledOnce();
  });

  it('keeps a pending prompt when the server cancellation fails', async () => {
    const cancel = vi.fn().mockRejectedValue(new Error('cancel failed'));
    const runtime = await mount({ promptInbox: { list: async () => [pending('m1')], cancel } });
    await runtime.value.refreshMessages('s');
    await expect(runtime.value.cancelPrompt('s', 'm1')).rejects.toThrow('cancel failed');
    expect(runtime.value.pendingPromptsBySession.s.map(({ id }) => id)).toEqual(['m1']);
  });

  it('marks a late admission after a failed cancellation', async () => {
    const admission = Promise.withResolvers<unknown>();
    const cancel = vi.fn().mockRejectedValue(new Error('cancel failed'));
    const submit = vi.fn(() => admission.promise);
    const runtime = await mount({ promptInbox: { submit, cancel } });
    const sending = runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'late' }] }, 'steer');
    await expect.poll(() => submit).toHaveBeenCalledOnce();
    const id = runtime.value.pendingPromptsBySession.s[0].id;
    await expect(runtime.value.cancelPrompt('s', id)).rejects.toThrow('cancel failed');
    admission.resolve(pending(id));
    await sending;
    expect(runtime.value.pendingPromptsBySession.s[0]).toMatchObject({ id, error: 'Cancellation failed; the message was admitted.' });
  });

  it('does not let a newer online prompt bypass an earlier queued one', async () => {
    const order: string[] = [];
    const prepare = vi.fn(async (input: { parts: { text?: string }[] }) => { order.push(`prepare:${input.parts[0]?.text}`); });
    const submit = vi.fn(async (input: { id?: string; parts: { text?: string }[] }) => {
      order.push(`submit:${input.parts[0]?.text}`);
      return { ...pending(input.id), id: input.id ?? 'm' };
    });
    const runtime = await mount({ promptInbox: { prepare, submit } }, undefined, { online: false });
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'one' }] }, 'steer');
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'two' }] }, 'steer');
    runtime.update({ online: true });
    await expect.poll(() => submit).toHaveBeenCalledTimes(2);
    expect(order).toEqual(['prepare:one', 'submit:one', 'prepare:two', 'submit:two']);
  });

  it('serializes preparation for one session', async () => {
    const first = Promise.withResolvers<void>();
    const prepare = vi.fn(async (input: { parts: { text?: string }[] }) => {
      if (input.parts[0]?.text === 'one') await first.promise;
    });
    const submit = vi.fn(async (input: { id?: string }) => ({ ...pending(input.id), id: input.id ?? 'm' }));
    const runtime = await mount({ promptInbox: { prepare, submit } }, undefined, { online: false });
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'one' }] }, 'steer');
    await runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'two' }] }, 'steer');
    runtime.update({ online: true });
    await expect.poll(() => prepare).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    first.resolve();
    await expect.poll(() => submit).toHaveBeenCalledTimes(2);
  });

  it('restores rejected text, attachments and context', async () => {
    const client = { promptInbox: { submit: async () => { throw Object.assign(new Error('rejected'), { status: 400 }); } } };
    const runtime = await mount(client, undefined, { online: false });
    const input = {
      sessionID: 's',
      parts: [
        { type: 'text' as const, text: 'keep me' },
        { type: 'file' as const, url: textAttachment.uri, mime: textAttachment.mime, filename: textAttachment.filename },
      ],
      context: [{ kind: 'file' as const, path: '/src/a.ts', token: '@src/a.ts' }],
    };
    await runtime.value.submitPrompt(input, 'steer');
    runtime.update({ online: true });
    await expect.poll(() => runtime.value.pendingPromptsBySession.s[0]?.state).toBe('rejected');
    const restored = await runtime.value.cancelPrompt('s', runtime.value.pendingPromptsBySession.s[0].id);
    expect(restored?.context).toEqual(input.context);
    expect(restored?.parts).toEqual(input.parts);
  });

  it('does not admit on a stale client after preparation', async () => {
    const gate = Promise.withResolvers<void>();
    const oldSubmit = vi.fn();
    const oldClient = { __opencode: { contract: 'v2', directory: '/test-workspace' }, promptInbox: { prepare: vi.fn(async () => gate.promise), submit: oldSubmit } };
    const newSubmit = vi.fn(async (input: { id?: string }) => ({ ...pending(input.id), id: input.id ?? 'm' }));
    const newClient = { __opencode: { contract: 'v2', directory: '/test-workspace' }, promptInbox: { prepare: vi.fn(async () => undefined), submit: newSubmit } };
    const runtime = createTestInbox().configure({
      identity, client: oldClient as never, scope: 'test-workspace', isCurrentClient: (candidate) => candidate === oldClient,
      readMessages: async () => [], connected: true, online: true,
    });
    const sending = runtime.value.submitPrompt({ sessionID: 's', parts: [{ type: 'text', text: 'switch' }] }, 'steer');
    await expect.poll(() => oldClient.promptInbox.prepare).toHaveBeenCalledOnce();
    runtime.update({ client: newClient as never, isCurrentClient: (candidate) => candidate === newClient });
    gate.resolve();
    await sending;
    expect(oldSubmit).not.toHaveBeenCalled();
    await expect.poll(() => newSubmit).toHaveBeenCalledOnce();
  });

  describe('stored media references', () => {
    const media = { uri: `media:${'a'.repeat(64)}`, mime: 'image/png', filename: 'shot.png' };

    it('resolves only through the connection reader and stays out of tiles', async () => {
      const readMedia = vi.fn(async () => new TextEncoder().encode('pixels'));

      expect(isMediaReference(media)).toBe(true);
      expect(attachmentThumbnailUri(media)).toBeUndefined();
      expect(attachmentThumbnailUri(textAttachment)).toBe(textAttachment.uri);
      expect(await readAttachmentText(media, { readMedia })).toBe('pixels');
      expect(readMedia).toHaveBeenCalledWith('a'.repeat(64), undefined);
      await expect(readAttachmentText(media)).rejects.toThrow('unavailable');
      expect(() => validateAttachmentUri('media:not-a-hash')).toThrow('unavailable');
    });

    it('rejects known oversized media before retrieval and keeps missing metadata safe', async () => {
      const readMedia = vi.fn(async () => new Uint8Array([1]));
      const oversized = { ...media, bytes: MAX_MEDIA_REFERENCE_BYTES + 1 };

      await expect(prepareAttachmentFile(oversized, { readMedia })).rejects.toThrow('preview limit');
      expect(readMedia).not.toHaveBeenCalled();
      const prepared = await prepareAttachmentFile(media, { readMedia });
      expect(prepared.uri).toEqual(expect.any(String));
      prepared.release();
      expect(readMedia).toHaveBeenCalledOnce();
    });

    it('rejects an over-budget blob after the buffered read and writes nothing', async () => {
      const readMedia = vi.fn(async () => new Uint8Array(MAX_MEDIA_REFERENCE_BYTES + 1));

      await expect(prepareAttachmentFile(media, { readMedia })).rejects.toThrow('preview limit');
      expect(native.files.size).toBe(0);
    });

    it('materializes the blob into the existing temporary-file lifecycle', async () => {
      const readMedia = vi.fn(async () => new TextEncoder().encode('pixels'));
      const file = await prepareAttachmentFile(media, { readMedia });
      expect(native.files.get(file.uri)).toEqual(new TextEncoder().encode('pixels'));
      file.release();
      expect(native.files.size).toBe(0);

      await openAttachmentExternally(media, { readMedia });
      expect(native.shared).toHaveBeenCalledOnce();
      expect(native.files.size).toBe(0);
    });
  });

});
