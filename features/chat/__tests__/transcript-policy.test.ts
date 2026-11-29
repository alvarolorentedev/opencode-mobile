import { describe, expect, it, onTestFinished, vi } from 'vitest';

import * as format from '@/shared/presentation/format';
import { createProjectTranscript } from '@/features/chat/services/project-transcript';
import { transcriptAccess } from '@/features/chat/services/transcript-queries';
import { createAppStore } from '@/runtime/core/store';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { createServerQueryClient } from '@/shared/server-data/query-client';

const transport = vi.hoisted(() => ({
  messages: (..._args: unknown[]): unknown => undefined,
  message: (..._args: unknown[]): unknown => undefined,
}));

vi.mock('@/shared/protocol/services/session-service', async (original) => ({
  ...await original<typeof import('@/shared/protocol/services/session-service')>(),
  getSessionMessages: (...args: unknown[]) => transport.messages(...args),
  getSessionMessage: (...args: unknown[]) => transport.message(...args),
}));
vi.mock('@/shared/i18n/index', () => ({ getFormatLocale: () => 'en' }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: async () => null } }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-file-system', () => ({}));

const info = (id: string) => ({ id, role: 'assistant' as const, time: { created: 1 } });
type Message = {
  info: { id: string; role: 'assistant' | 'user'; time: { created: number; completed?: number } };
  parts: any[];
};
const toolRecord = (id: string): Message => ({
  info: info(id),
  parts: [{ id: `${id}-tool`, sessionID: 's', messageID: id, type: 'tool' as const, callID: id, tool: 'bash', state: { status: 'running' as const, input: { command: 'ls' }, title: 'bash' } }],
});
const textRecord = (id: string, text = 'Hello'): Message => ({
  info: info(id),
  parts: [{ id: `${id}-text`, sessionID: 's', messageID: id, type: 'text' as const, text }],
});
const completedTextRecord = (id: string, text = 'Hello'): Message => ({
  info: { ...info(id), time: { created: 1, completed: 2 } },
  parts: [{ id: `${id}-text`, sessionID: 's', messageID: id, type: 'text' as const, text }],
});
const stampedRecord = (id: string, created: number, text = id): Message => ({
  info: { ...info(id), time: { created } },
  parts: [{ id: `${id}-text`, sessionID: 's', messageID: id, type: 'text' as const, text }],
});
const stampedCompletedRecord = (id: string, created: number, text = id): Message => ({
  info: { ...info(id), time: { created, completed: created + 1 } },
  parts: [{ id: `${id}-text`, sessionID: 's', messageID: id, type: 'text' as const, text }],
});
const userRecord = (id: string, text = 'Hello'): Message => ({
  info: { id, role: 'user', time: { created: 1 } },
  parts: [{ id: `${id}-text`, sessionID: 's', messageID: id, type: 'text' as const, text }],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const page = (records: Message[], hasMore = false, nextBefore = hasMore ? 'cursor' : undefined) => ({ records, hasMore, nextBefore });

function mountTranscript(
  initial: Record<string, Message[]>,
  getSessionMessages: (...args: any[]) => unknown,
  getSessionMessage: (...args: any[]) => unknown = vi.fn(async () => undefined),
) {
  const store = createAppStore({ settings: { serverUrl: 'http://server.test', username: '', password: '', directory: '/repo' },
    chatPreferences: {} as never, controlPlaneUrl: '' });
  const client = { __opencode: { contract: 'v2', directory: '/repo' } } as ScopedOpencodeClient;
  const queryClient = createServerQueryClient();
  const identity = { connectionId: 'test', connectionScope: 'scope', authRevision: 0 };
  const scopeKey = 'transcript-test-workspace';
  const access = transcriptAccess(queryClient, identity, client);
  transport.messages = getSessionMessages;
  transport.message = getSessionMessage;
  for (const [id, records] of Object.entries(initial)) access.restore(id, records as format.SessionMessageRecord[]);
  const value = createProjectTranscript({ store, queryClient, clock: Date.now }, {
    client, identity, scopeKey, activeProjectPath: '/repo', isCurrentClient: (candidate) => candidate === client,
  });
  value.hydrate('s', () => true);
  onTestFinished(() => { value.dispose(); queryClient.clear(); });

  return { value, client, access, view: {
    messages: () => value.readDisplayedSession('s'),
    canonical: () => access.read('s'),
    window: () => access.window('s'),
    hydrating: () => store.getState().transcriptUi[scopeKey]?.hydratingSessionIds.s,
  } };
}

const ids = (records: Message[]) => records.map((item) => item.info.id);
const textOf = (record: Message | undefined) => record?.parts.find((part) => part.type === 'text')?.text;

describe('transcript refresh policy', () => {
  it('cold load downloads one newest window with a single read', async () => {
    const getSessionMessages = vi.fn(async (_client: unknown, _id: string, _options?: { before?: string }) => page([textRecord('a'), textRecord('b')]));
    const { view, value } = await mountTranscript({}, getSessionMessages);
    await value.refreshMessages('s');
    expect(ids(view.messages())).toEqual(['a', 'b']);
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 200, fresh: true });
  });

  it('reconciles one live message without re-reading the newest page', async () => {
    const getSessionMessages = vi.fn(async () => page([textRecord('a'), textRecord('b')]));
    const getSessionMessage = vi.fn(async () => ({ id: 'b', type: 'assistant', time: { created: 1 },
      content: [{ type: 'text', text: 'streamed reply' }] }));
    const { view, value, client } = await mountTranscript({ s: [userRecord('u'), textRecord('b', 'partial')] }, getSessionMessages, getSessionMessage);
    await value.refreshMessages('s', true, { messageId: 'b' });
    expect(getSessionMessages).not.toHaveBeenCalled();
    expect(getSessionMessage).toHaveBeenCalledWith(client, 's', 'b');
    const latest = view.messages().find((record) => record.info.id === 'b')?.parts[0];
    expect(latest?.type === 'text' ? latest.text : undefined).toBe('streamed reply');
    expect(view.messages()[0].info.id).toBe('u');
  });

  it('adopts a completed server reply after missed terminal events', async () => {
    const getSessionMessages = vi.fn(async () => page([userRecord('u'), completedTextRecord('a', 'server final')]));
    const { view, value } = await mountTranscript({ s: [userRecord('u'), textRecord('a', 'partial')] }, getSessionMessages);
    value.applyEvent({
      type: 'session.text.delta', created: 3,
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: ' live' },
    } as never);
    expect(textOf(view.messages().at(-1))).toBe('partial live');

    await value.refreshMessages('s');

    expect(textOf(view.messages().at(-1))).toBe('server final');
  });

  it('does not clear a live reply when the targeted read is older than the stream', async () => {
    const read = deferred<{ id: string; type: 'assistant'; time: { created: number }; content: { type: 'text'; text: string }[] }>();
    const getSessionMessages = vi.fn(async () => page([]));
    const getSessionMessage = vi.fn(() => read.promise);
    const { view, value } = await mountTranscript(
      { s: [userRecord('u'), textRecord('a', 'old')] },
      getSessionMessages,
      getSessionMessage,
    );
    value.applyEvent({
      type: 'session.text.delta', created: 3,
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: ' newer' },
    } as never);

    const refresh = value.refreshMessages('s', true, { messageId: 'a' });
    value.applyEvent({
      type: 'session.text.delta', created: 4,
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: ' while-reading' },
    } as never);
    read.resolve({ id: 'a', type: 'assistant', time: { created: 1 }, content: [{ type: 'text', text: 'old' }] });
    await refresh;

    expect(textOf(view.messages().at(-1))).toBe('old newer while-reading');
  });

  it('settles a targeted record absent from the window without inserting it', async () => {
    const held = [stampedRecord('tail', 500)];
    const target = stampedCompletedRecord('a', 1, 'old server reply');
    const getSessionMessages = vi.fn(async () => page([target]));
    const getSessionMessage = vi.fn(async () => ({
      id: 'a', type: 'assistant', time: { created: 1, completed: 2 },
      content: [{ type: 'text', text: 'old server reply' }],
    }));
    const { view, value } = await mountTranscript({ s: held }, getSessionMessages, getSessionMessage);
    value.applyEvent({
      type: 'session.step.started', created: 1,
      data: { sessionID: 's', assistantMessageID: 'a', started: 1, model: { providerID: 'p', id: 'm' } },
    } as never);
    expect(value.liveMessageIds('s')).toEqual(['a']);

    await value.refreshMessages('s', true, { messageIds: ['a'] });

    expect(value.liveMessageIds('s')).toEqual([]);
    expect(ids(view.messages())).toEqual(['tail']);
    expect(getSessionMessages).not.toHaveBeenCalled();
  });

  it('uses one bounded recovery page before targeting a long live set', async () => {
    const records = Array.from({ length: 25 }, (_, index) => stampedCompletedRecord(`a${index}`, index + 2));
    const getSessionMessages = vi.fn(async () => page(records));
    const getSessionMessage = vi.fn(async () => undefined);
    const { value, client } = await mountTranscript({ s: [stampedRecord('a0', 1)] }, getSessionMessages, getSessionMessage);
    for (let index = 0; index < 25; index += 1) {
      value.applyEvent({
        type: 'session.step.started', created: index + 2,
        data: { sessionID: 's', assistantMessageID: `a${index}`, started: index + 2, model: { providerID: 'p', id: 'm' } },
      } as never);
    }
    expect(value.liveMessageIds('s')).toHaveLength(25);

    await value.refreshMessages('s', true, { messageIds: value.liveMessageIds('s') });

    expect(getSessionMessages).toHaveBeenCalledExactlyOnceWith(client, 's', { limit: 200 });
    expect(getSessionMessage).not.toHaveBeenCalled();
    expect(value.liveMessageIds('s')).toEqual([]);
  });

  it('falls back to one bounded page when single-message reads are unsupported', async () => {
    const getSessionMessages = vi.fn(async () => page([stampedCompletedRecord('a', 1)]));
    const getSessionMessage = vi.fn(async () => { throw { status: 405 }; });
    const { value, client } = await mountTranscript({}, getSessionMessages, getSessionMessage);
    value.appendUserMessage('s', { id: 'u', createdAt: 0, text: 'prompt', attachments: [] });
    value.applyEvent({
      type: 'session.step.started', created: 1,
      data: { sessionID: 's', assistantMessageID: 'a', started: 1, model: { providerID: 'p', id: 'm' } },
    } as never);

    await value.refreshMessages('s', true, { messageIds: ['a'] });

    expect(getSessionMessage).toHaveBeenCalledOnce();
    expect(getSessionMessages).toHaveBeenCalledExactlyOnceWith(client, 's', { limit: 200 });
    expect(value.liveMessageIds('s')).toEqual([]);
  });

  it('settles other live messages when one targeted read fails', async () => {
    const getSessionMessages = vi.fn(async () => page([]));
    const getSessionMessage = vi.fn(async (_client: unknown, _session: string, id: string) => {
      if (id === 'a') throw new Error('offline');
      return {
        id, type: 'assistant', time: { created: 2, completed: 3 },
        content: [{ type: 'text', text: 'server' }],
      };
    });
    const { value } = await mountTranscript({ s: [stampedRecord('tail', 10)] }, getSessionMessages, getSessionMessage);
    for (const id of ['a', 'b']) {
      value.applyEvent({
        type: 'session.step.started', created: 2,
        data: { sessionID: 's', assistantMessageID: id, started: 2, model: { providerID: 'p', id: 'm' } },
      } as never);
    }

    await value.refreshMessages('s', true, { messageIds: ['a', 'b'] });

    expect(value.liveMessageIds('s')).toEqual(['a']);
  });

  it('rotates the bounded target set so a late live message is not starved', async () => {
    const ids = Array.from({ length: 21 }, (_, index) => `a${index}`);
    const getSessionMessages = vi.fn(async () => page([]));
    const getSessionMessage = vi.fn(async (_client: unknown, _session: string, id: string) => {
      if (id !== 'a20') throw new Error('offline');
      return {
        id, type: 'assistant', time: { created: 21, completed: 22 },
        content: [{ type: 'text', text: 'late' }],
      };
    });
    const { value } = await mountTranscript({ s: [stampedRecord('tail', 1000)] }, getSessionMessages, getSessionMessage);
    for (const [index, id] of ids.entries()) {
      value.applyEvent({
        type: 'session.step.started', created: index + 1,
        data: { sessionID: 's', assistantMessageID: id, started: index + 1, model: { providerID: 'p', id: 'm' } },
      } as never);
    }

    await value.refreshMessages('s', true, { messageIds: ids });
    await value.refreshMessages('s', true, { messageIds: value.liveMessageIds('s') });

    expect(getSessionMessage).toHaveBeenCalledWith(expect.anything(), 's', 'a20');
    expect(value.liveMessageIds('s')).not.toContain('a20');
  });

  it('does not settle a live message from a rejected targeted snapshot', async () => {
    const pageRead = deferred<ReturnType<typeof page>>();
    const getSessionMessages = vi.fn(() => pageRead.promise);
    const getSessionMessage = vi.fn(async () => ({
      id: 'a', type: 'assistant', time: { created: 5, completed: 6 },
      content: [{ type: 'text', text: 'older' }],
    }));
    const { view, value } = await mountTranscript(
      { s: [stampedRecord('a', 5, 'partial')] }, getSessionMessages, getSessionMessage,
    );
    value.applyEvent({
      type: 'session.step.started', created: 5,
      data: { sessionID: 's', assistantMessageID: 'a', started: 5, model: { providerID: 'p', id: 'm' } },
    } as never);
    const refresh = value.refreshMessages('s');
    value.applyEvent({
      type: 'session.text.started', created: 6,
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0 },
    } as never);
    value.applyEvent({
      type: 'session.text.delta', created: 6,
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: ' live' },
    } as never);
    pageRead.resolve(page([{
      ...stampedCompletedRecord('a', 5, 'server final'),
      info: { ...info('a'), time: { created: 5, completed: 10 } },
    }]));
    await refresh;
    expect(value.liveMessageIds('s')).toEqual(['a']);
    expect(view.canonical().at(-1)?.info.time.completed).toBe(10);

    await value.refreshMessages('s', true, { messageId: 'a' });

    expect(value.liveMessageIds('s')).toEqual(['a']);
  });

  it('does not apply an in-flight recovery page after a window rewrite', async () => {
    const recovery = deferred<ReturnType<typeof page>>();
    const getSessionMessages = vi.fn()
      .mockImplementationOnce(() => recovery.promise)
      .mockImplementation(async () => page([stampedRecord('rewrite', 100)]));
    const getSessionMessage = vi.fn(async () => undefined);
    const { view, value } = await mountTranscript({ s: [stampedRecord('tail', 50)] }, getSessionMessages, getSessionMessage);
    const ids = Array.from({ length: 21 }, (_, index) => `a${index}`);
    for (const [index, id] of ids.entries()) {
      value.applyEvent({
        type: 'session.step.started', created: index + 1,
        data: { sessionID: 's', assistantMessageID: id, started: index + 1, model: { providerID: 'p', id: 'm' } },
      } as never);
    }

    const targeted = value.refreshMessages('s', true, { messageIds: ids });
    await Promise.resolve();
    await value.refreshMessages('s', true, { mode: 'initial' });
    recovery.resolve(page(ids.map((id, index) => stampedCompletedRecord(id, index + 1))));
    await targeted;

    expect(ids).toHaveLength(21);
    expect(view.messages().map((item) => item.info.id)).toEqual(['rewrite']);
    expect(value.liveMessageIds('s')).toHaveLength(21);
    expect(getSessionMessage).not.toHaveBeenCalled();
  });

  it('stops a targeted recovery after a window rewrite', async () => {
    const target = deferred<{ id: string; type: 'assistant'; time: { created: number; completed: number }; content: { type: 'text'; text: string }[] }>();
    const getSessionMessages = vi.fn(async () => page([stampedRecord('rewrite', 100)]));
    const getSessionMessage = vi.fn((_client: unknown, _session: string, id: string) => {
      if (id === 'a') return target.promise;
      throw new Error('b must not be read');
    });
    const { value } = await mountTranscript({ s: [stampedRecord('tail', 50)] }, getSessionMessages, getSessionMessage);
    for (const id of ['a', 'b']) {
      value.applyEvent({
        type: 'session.step.started', created: 2,
        data: { sessionID: 's', assistantMessageID: id, started: 2, model: { providerID: 'p', id: 'm' } },
      } as never);
    }
    const recovery = value.refreshMessages('s', true, { messageIds: ['a', 'b'] });
    await Promise.resolve();
    await value.refreshMessages('s', true, { mode: 'initial' });
    target.resolve({
      id: 'a', type: 'assistant', time: { created: 2, completed: 3 },
      content: [{ type: 'text', text: 'stale' }],
    });
    await recovery;

    expect(getSessionMessage).toHaveBeenCalledOnce();
    expect(getSessionMessage).toHaveBeenCalledWith(expect.anything(), 's', 'a');
    expect(value.liveMessageIds('s')).toEqual(['a', 'b']);
  });

  it('does not settle a joined coalesced read using a later caller revision', async () => {
    const target = deferred<{ id: string; type: 'assistant'; time: { created: number; completed: number }; content: { type: 'text'; text: string }[] }>();
    const getSessionMessages = vi.fn(async () => page([]));
    const getSessionMessage = vi.fn(() => target.promise);
    const { value } = await mountTranscript({ s: [stampedRecord('tail', 50)] }, getSessionMessages, getSessionMessage);
    value.applyEvent({
      type: 'session.step.started', created: 10,
      data: { sessionID: 's', assistantMessageID: 'a', started: 10, model: { providerID: 'p', id: 'm' } },
    } as never);
    const first = value.refreshMessages('s', true, { messageIds: ['a'] });
    await Promise.resolve();
    value.applyEvent({
      type: 'session.text.delta', created: 11,
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: ' live' },
    } as never);
    const second = value.refreshMessages('s', true, { messageIds: ['a'] });
    target.resolve({
      id: 'a', type: 'assistant', time: { created: 10, completed: 12 },
      content: [{ type: 'text', text: 'server' }],
    });
    await Promise.all([first, second]);

    expect(value.liveMessageIds('s')).toEqual(['a']);
  });

  it('reconciles live messages after an initial-window read', async () => {
    const getSessionMessages = vi.fn(async () => page([stampedRecord('tail', 100)]));
    const getSessionMessage = vi.fn(async () => ({
      id: 'a', type: 'assistant', time: { created: 1, completed: 2 },
      content: [{ type: 'text', text: 'old' }],
    }));
    const { value } = await mountTranscript({ s: [stampedRecord('tail', 100)] }, getSessionMessages, getSessionMessage);
    value.applyEvent({
      type: 'session.step.started', created: 1,
      data: { sessionID: 's', assistantMessageID: 'a', started: 1, model: { providerID: 'p', id: 'm' } },
    } as never);

    await value.refreshMessages('s', true, { mode: 'initial', reconcileLive: true });

    expect(getSessionMessage).toHaveBeenCalledWith(expect.anything(), 's', 'a');
    expect(value.liveMessageIds('s')).toEqual([]);
  });

  it('settles live messages from accepted older-history records', async () => {
    const getSessionMessages = vi.fn()
      .mockResolvedValueOnce(page([stampedRecord('tail', 100)], true, 'cursor'))
      .mockResolvedValueOnce(page([stampedCompletedRecord('a', 1, 'old')]));
    const { value } = await mountTranscript({ s: [stampedRecord('tail', 100)] }, getSessionMessages);
    await value.refreshMessages('s', true, { mode: 'initial' });
    value.applyEvent({
      type: 'session.step.started', created: 1,
      data: { sessionID: 's', assistantMessageID: 'a', started: 1, model: { providerID: 'p', id: 'm' } },
    } as never);

    await value.loadOlderMessages('s');

    expect(value.liveMessageIds('s')).toEqual([]);
  });

  it('keeps an unchanged large user record by identity on merge', () => {
    const url = `data:video/mp4;base64,${'A'.repeat(120_000)}`;
    const prior = {
      info: { id: 'u', sessionID: 's', role: 'user' as const, time: { created: 1 } },
      parts: [{ id: 'u-file', sessionID: 's', messageID: 'u', type: 'file' as const, url, mime: 'video/mp4', filename: 'clip.mp4' }],
    };
    const previous = [prior];
    const next = format.mergeSessionMessageWindow(previous, [structuredClone(prior)]);
    expect(next).toBe(previous);
  });

  it('tail merge appends new records without dropping the held window', async () => {
    const getSessionMessages = vi.fn(async (_client: unknown, _id: string, _options?: { before?: string }) => page([toolRecord('b'), toolRecord('c')]));
    const { view, value } = await mountTranscript({ s: [toolRecord('a'), toolRecord('b')] }, getSessionMessages);
    await value.refreshMessages('s');
    expect(ids(view.messages())).toEqual(['a', 'b', 'c']);
    // Reconcile is a single newest-page fetch, never a backfill scan.
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 20 });
  });

  it('tail merge keeps older loaded history beyond the initial window', async () => {
    const held = Array.from({ length: 300 }, (_value, index) => textRecord(`h${index}`));
    const getSessionMessages = vi.fn(async (_client: unknown, _id: string, _options?: { before?: string }) => page([textRecord('h299'), textRecord('new')]));
    const { view, value } = await mountTranscript({ s: held }, getSessionMessages);
    await value.refreshMessages('s');
    expect(view.messages()).toHaveLength(301);
    expect(view.messages()[0].info.id).toBe('h0');
    expect(view.messages().at(-1)?.info.id).toBe('new');
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 20 });
  });

  it('repairs a missing paging window for held records before paging back', async () => {
    const newest = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'].map((id) => textRecord(id));
    const getSessionMessages = vi.fn(async (_client, _id, options: { before?: string }) => {
      if (!options.before) {
        return page(newest, true, 'older-cursor');
      }
      return page([textRecord('a')], false);
    });
    const { view, value } = await mountTranscript({ s: [textRecord('b'), textRecord('c')] }, getSessionMessages);
    await value.refreshMessages('s', true);
    expect(view.window()).toEqual({ nextBefore: 'older-cursor', hasMore: true });
    expect(ids(view.messages())).toEqual(['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k']);

    await value.loadOlderMessages('s');
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 20 });
    expect(getSessionMessages.mock.calls[1][2]).toEqual({ limit: 200, before: 'older-cursor' });
    expect(ids(view.messages())).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k']);
    expect(view.window()!.hasMore).toBe(false);
  });

  it('repairs a missing window with one read, then pages on the next scroll', async () => {
    const getSessionMessages = vi.fn(async (_client, _id, options: { before?: string }) => {
      if (!options.before) {
        return page([textRecord('b'), textRecord('c')], true, 'older-cursor');
      }
      return page([textRecord('a')], false);
    });
    const { view, value } = await mountTranscript({ s: [textRecord('c')] }, getSessionMessages);
    await value.loadOlderMessages('s');
    // The repair is one newest-window read; it does not chain an older page.
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 200, fresh: true });
    expect(ids(view.messages())).toEqual(['b', 'c']);
    expect(view.window()).toEqual({ nextBefore: 'older-cursor', hasMore: true });

    await value.loadOlderMessages('s');
    expect(getSessionMessages).toHaveBeenCalledTimes(2);
    expect(getSessionMessages.mock.calls[1][2]).toEqual({ limit: 200, before: 'older-cursor' });
    expect(ids(view.messages())).toEqual(['a', 'b', 'c']);
    expect(view.window()!.hasMore).toBe(false);
  });

  it('keeps held records for a deferred or empty tail page', async () => {
    const held = [toolRecord('a')];
    const getSessionMessages = vi.fn(async () => page([]));
    const { view, value } = await mountTranscript({ s: held }, getSessionMessages);
    await value.refreshMessages('s');
    expect(view.messages()).toBe(held);
  });

  it('never hydrates the empty state for a silent background refresh', async () => {
    const gate = deferred<ReturnType<typeof page>>();
    const getSessionMessages = vi.fn(() => gate.promise);
    const { view, value } = await mountTranscript({}, getSessionMessages);

    const silent = value.refreshMessages('s', true);
    expect(view.hydrating()).not.toBe(true);

    gate.resolve(page([]));
    await silent;
    expect(view.hydrating()).not.toBe(true);

    // An explicit open still owns the skeleton until its read settles.
    const explicitGate = deferred<ReturnType<typeof page>>();
    getSessionMessages.mockImplementationOnce(() => explicitGate.promise);
    const explicit = value.refreshMessages('s');
    expect(view.hydrating()).toBe(true);

    explicitGate.resolve(page([]));
    await explicit;
    expect(view.hydrating()).toBe(false);
  });

  it('adopts the fetched page when a burst does not overlap the held window', async () => {
    const getSessionMessages = vi.fn(async (_client: unknown, _id: string, _options?: { before?: string }) => page([textRecord('x'), textRecord('y')]));
    const { view, value } = await mountTranscript({ s: [toolRecord('a'), toolRecord('b')] }, getSessionMessages);
    await value.refreshMessages('s');
    expect(ids(view.messages())).toEqual(['x', 'y']);
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 20 });
  });

  it('loads history older than the initial window and reaches the first record', async () => {
    const history = Array.from({ length: 320 }, (_value, index) => textRecord(`m${index}`));
    const getSessionMessages = vi.fn(async (_client, _id, options: { before?: string }) => {
      if (!options.before) {
        return page(history.slice(20), true, 'cursor-300');
      }
      return page(history.slice(0, 20), false);
    });
    const { view, value } = await mountTranscript({}, getSessionMessages);
    await value.refreshMessages('s');
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 200, fresh: true });
    expect(view.messages()).toHaveLength(300);

    await value.loadOlderMessages('s');
    expect(getSessionMessages).toHaveBeenCalledTimes(2);
    expect(getSessionMessages.mock.calls[1][2]).toEqual({ limit: 200, before: 'cursor-300' });
    expect(view.messages()).toHaveLength(320);
    expect(view.messages()[0].info.id).toBe('m0');
    expect(view.messages().at(-1)?.info.id).toBe('m319');
    expect(view.window()!.hasMore).toBe(false);

    await value.loadOlderMessages('s');
    expect(getSessionMessages).toHaveBeenCalledTimes(2);
  });

  it('replace discards the held window for a server-side rewrite', async () => {
    const getSessionMessages = vi.fn(async (_client: unknown, _id: string, _options?: { before?: string }) => page([textRecord('z')]));
    const { view, value } = await mountTranscript({ s: [toolRecord('a'), toolRecord('b')] }, getSessionMessages);
    await value.refreshMessages('s', true, { mode: 'replace' });
    expect(ids(view.messages())).toEqual(['z']);
    expect(getSessionMessages).toHaveBeenCalledTimes(1);
    expect(getSessionMessages.mock.calls[0][2]).toEqual({ limit: 200, fresh: true });
  });

  it('keeps the initial prompt above assistant records when an older tail resolves late', async () => {
    const older = deferred<ReturnType<typeof page>>();
    const newer = deferred<ReturnType<typeof page>>();
    const responses = [older.promise, newer.promise];
    let call = 0;
    const getSessionMessages = vi.fn(async () => responses[call++]);
    const { view, value } = await mountTranscript(
      { s: [userRecord('u1', 'plan ux improvements')] },
      getSessionMessages,
    );

    const olderRefresh = value.refreshMessages('s');
    const newerRefresh = value.refreshMessages('s');

    // The newer page no longer contains the initial prompt.
    newer.resolve(page([textRecord('a1'), textRecord('a2')]));
    await newerRefresh;
    expect(ids(view.messages())).toEqual(['a1', 'a2']);

    // The late page still has it; it must be inserted before a1, not appended
    // below the assistant reply.
    older.resolve(page([userRecord('u1', 'plan ux improvements'), textRecord('a1')]));
    await olderRefresh;
    expect(ids(view.messages())).toEqual(['u1', 'a1', 'a2']);
  });

  it('does not replace a newer window with a stale non-overlapping page', async () => {
    const older = deferred<ReturnType<typeof page>>();
    const newer = deferred<ReturnType<typeof page>>();
    const responses = [older.promise, newer.promise];
    let call = 0;
    const getSessionMessages = vi.fn(async () => responses[call++]);
    const { view, value } = await mountTranscript({ s: [textRecord('a1')] }, getSessionMessages);

    const olderRefresh = value.refreshMessages('s');
    const newerRefresh = value.refreshMessages('s');

    newer.resolve(page([textRecord('c1'), textRecord('c2')]));
    await newerRefresh;
    expect(ids(view.messages())).toEqual(['c1', 'c2']);

    older.resolve(page([textRecord('b1')]));
    await olderRefresh;
    expect(ids(view.messages())).toEqual(['c1', 'c2']);
  });

  it('drops a tail response that started before a window rewrite', async () => {
    const tail = deferred<ReturnType<typeof page>>();
    const rewrite = deferred<ReturnType<typeof page>>();
    const responses = [tail.promise, rewrite.promise];
    let call = 0;
    const getSessionMessages = vi.fn(async () => responses[call++]);
    const { view, value } = await mountTranscript({ s: [textRecord('a1')] }, getSessionMessages);

    const tailRefresh = value.refreshMessages('s');
    const rewriteRefresh = value.refreshMessages('s', true, { mode: 'replace' });

    rewrite.resolve(page([textRecord('z1')]));
    await rewriteRefresh;
    expect(ids(view.messages())).toEqual(['z1']);

    tail.resolve(page([textRecord('a1'), textRecord('a2')]));
    await tailRefresh;
    expect(ids(view.messages())).toEqual(['z1']);
  });
});
