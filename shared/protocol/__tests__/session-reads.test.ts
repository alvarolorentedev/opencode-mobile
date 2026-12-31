import { describe, it, expect, vi } from 'vitest';

import { buildV2Client } from '@/shared/protocol/opencode/v2-client';
import { coalesceRead } from '@/shared/protocol/opencode/in-flight';
import { PromptPreparationConflictError } from '@/shared/protocol/opencode/prompt-inbox';
import {
  findSessionForNavigation,
  getActiveSessionStatuses,
  getSessionMessages,
  getSessionDiff,
  listSessionChildren,
  listSessions,
  createSession,
  executeCommand,
  switchSessionAgent,
  switchSessionModel,
  compactSession,
  generateSessionText,
  isKnownProjectLocation,
} from '@/shared/protocol/services/session-service';

// The SDK entrypoint and the app's client helper are replaced with the test's
// own API/client doubles; `../client` and `./client` resolve to the same file
// id as the alias, so `buildV2Client` uses the stubbed helpers.
const h = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock('@opencode/client', () => ({ OpenCode: { make: () => h.api } }));
vi.mock('@/shared/protocol/opencode/client/fetch', () => ({
  getServerBase: () => ({ origin: 'http://test', pathPrefix: '' }),
  getRequestHeaders: () => ({}),
  createPrefixFetch: () => () => {},
}));

function deferred() {
  let resolve: (value: unknown) => void, reject: (reason?: unknown) => void;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve: resolve!, reject: reject! };
}

const history = Array.from({ length: 4300 }, (_, i) => ({ id: `m-${i}`, type: 'user', text: `Message ${i}`, time: { created: i } }));
let messageCalls = 0;
let listCalls = 0;
const api = {
  message: { async list({ sessionID, limit, cursor, order }: any) {
    expect(sessionID).toBe('s');
    expect(limit).toBe(20);
    if (cursor) expect(order).toBeUndefined();
    else expect(order).toBe('desc');
    messageCalls++;
    const offset = cursor ? Number(cursor) : 0;
    const newest = [...history].reverse();
    const data = newest.slice(offset, offset + limit);
    // V2 returns a positional cursor for every non-empty page, including the last.
    return { data, cursor: { next: data.length ? String(offset + limit) : null } };
  } },
  session: {
    async list() { listCalls++; await Promise.resolve(); return { data: [{ id: 's', time: { created: 0, updated: 1 }, location: { directory: '/repo' } }] }; },
    async active() { return { s: {} }; },
    async diff({ from }: any) { expect(from).toBe('m-4299'); return []; },
  },
};
h.api = api;
const client = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);

describe('session reads', () => {
  it('switches a session model through the SDK and rejects unsupported clients', async () => {
    const switchModel = vi.fn(async () => undefined);
    const client = { api: { session: { switchModel } } } as never;
    const model = { id: 'deepseek', providerID: 'opencode', variant: 'max' };

    await switchSessionModel(client, 's', model);
    expect(switchModel).toHaveBeenCalledWith({ sessionID: 's', model });
    expect(() => switchSessionModel({ api: undefined } as never, 's', model)).toThrow('OpenCode 2');
  });

  it('switches a session agent through the SDK and rejects unsupported clients', async () => {
    const switchAgent = vi.fn(async () => undefined);
    const client = { api: { session: { switchAgent } } } as never;

    await switchSessionAgent(client, 's', 'plan');
    expect(switchAgent).toHaveBeenCalledWith({ sessionID: 's', agent: 'plan' });
    expect(() => switchSessionAgent({ api: undefined } as never, 's', 'plan')).toThrow('OpenCode 2');
  });

  it('creates a V2 session with the inherited agent, model, and permissions', async () => {
    const create = vi.fn(async () => ({
      id: 's', projectID: 'p', time: { created: 0, updated: 0 }, location: { directory: '/repo' },
    }));
    const client = { __opencode: { contract: 'v2', directory: '/repo' }, api: { session: { create } } } as never;
    const input = {
      title: 'Inherited',
      agent: 'plan',
      model: { providerID: 'openai', id: 'gpt-5', variant: 'high' },
      permissions: [{ action: 'edit', resource: '*', effect: 'ask' as const }],
    };

    await createSession(client, input);
    expect(create).toHaveBeenCalledWith({ ...input, location: { directory: '/repo' } });
  });

  it('treats a session lookup 404 as missing and propagates other failures', async () => {
    const missing = Object.assign(new Error('Unknown session'), { status: 404 });
    const get = vi.fn().mockRejectedValueOnce(new Error('Transport: Unknown session', { cause: missing }))
      .mockRejectedValueOnce(Object.assign(new Error('Service unavailable'), { status: 503 }));
    const scoped = { api: { session: { get } } } as never;
    await expect(findSessionForNavigation(scoped, 'missing')).resolves.toBeUndefined();
    await expect(findSessionForNavigation(scoped, 'missing')).rejects.toThrow('Service unavailable');
  });

  it('only treats an explicit project-location miss as confirmed absence', async () => {
    const locationClient = (get: ReturnType<typeof vi.fn>) => ({
      __opencode: { contract: 'v2', directory: '/previous' }, api: { location: { get } },
    }) as never;
    await expect(isKnownProjectLocation(locationClient(vi.fn().mockRejectedValueOnce(
      Object.assign(new Error('Not found'), { status: 404, cause: { _tag: 'LocationNotFoundError' } }),
    )))).resolves.toBe(false);
    await expect(isKnownProjectLocation(locationClient(vi.fn().mockRejectedValueOnce(
      Object.assign(new Error('Invalid directory (400)'), { status: 400 }),
    )))).rejects.toThrow('Invalid directory');
    await expect(isKnownProjectLocation(locationClient(vi.fn().mockRejectedValueOnce(
      Object.assign(new Error('Not found (404)'), { status: 404 }),
    )))).rejects.toThrow('Not found');
    await expect(isKnownProjectLocation(locationClient(vi.fn().mockRejectedValueOnce(
      Object.assign(new Error('Service unavailable'), { status: 503 }),
    )))).rejects.toThrow('Service unavailable');
    await expect(isKnownProjectLocation(locationClient(vi.fn().mockResolvedValueOnce({
      project: { id: 'p', canonical: '/previous', directory: '/previous' },
    })))).resolves.toBe(true);
  });

  it('identifies transport failure before the prompt admission request', async () => {
    const prompt = vi.fn();
    const previous = h.api;
    h.api = { session: { switchAgent: async () => { throw new Error('Failed to fetch'); }, prompt } };
    const scoped = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' });
    h.api = previous;
    await expect(scoped.promptInbox!.prepare({ sessionID: 's', agent: 'build', parts: [] }, { agent: false, model: false, instructions: false })).rejects.toThrow('Failed to fetch');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('reconciles a checkpointed preparation without overwriting a newer model', async () => {
    const previous = h.api;
    h.api = { session: { get: async () => ({ agent: 'build', model: { id: 'new-model', providerID: 'p' } }) } };
    const scoped = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' });
    h.api = previous;
    const prepared = { agent: false, model: false, instructions: true };
    await expect(scoped.promptInbox!.prepare({
      sessionID: 's', agent: 'build', model: { providerID: 'p', modelID: 'captured-model' }, parts: [],
    }, prepared, { verify: true })).rejects.toBeInstanceOf(PromptPreparationConflictError);
    expect(prepared.model).toBe(false);
  });

  it('accepts a checkpointed preparation when the session still matches', async () => {
    const previous = h.api;
    h.api = { session: { get: async () => ({ agent: 'build', model: { id: 'captured-model', providerID: 'p', variant: 'max' } }) } };
    const scoped = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' });
    h.api = previous;
    const prepared = { agent: false, model: false, instructions: true };
    await scoped.promptInbox!.prepare({
      sessionID: 's', agent: 'build', variant: 'max', model: { providerID: 'p', modelID: 'captured-model' }, parts: [],
    }, prepared, { verify: true });
    expect(prepared).toEqual({ agent: true, model: true, instructions: true });
  });

  it('executes exact plugin names with arguments, files and mentions after agent selection, and propagates failures', async () => {
    const calls: string[] = [];
    const command = vi.fn(async () => { calls.push('command'); });
    const scoped = { __opencode: { contract: 'v2', directory: '/repo' }, api: { session: {
      switchAgent: async () => { calls.push('agent'); },
      switchModel: async () => { calls.push('model'); }, command,
    } } } as never;
    const args = ' "two words" @src/a.ts @general @skill\nnext  ';
    await executeCommand(scoped, 's', 'Plugin:Echo', args, {
      agent: 'build',
      attachments: [{ uri: 'data:text/plain;base64,YQ==', filename: 'a.txt' }],
      context: [{ kind: 'file', path: '/repo/src/a.ts', token: '@src/a.ts' },
        { kind: 'agent', name: 'general', token: '@general' }, { kind: 'skill', id: 'skill-id', name: 'skill', token: '@skill' }],
    });
    expect(calls).toEqual(['agent', 'command']);
    expect(command).toHaveBeenCalledWith({ sessionID: 's', name: 'Plugin:Echo', text: args,
      files: [{ uri: 'data:text/plain;base64,YQ==', name: 'a.txt' }, { uri: 'file:///repo/src/a.ts', name: 'src/a.ts', mention: { start: 13, end: 22, text: '@src/a.ts' } }],
      agents: [{ name: 'general', mention: { start: 23, end: 31, text: '@general' } }],
      skills: [{ id: 'skill-id', mention: { start: 32, end: 38, text: '@skill' } }],
    });
    command.mockRejectedValueOnce(new Error('Plugin failed') as never);
    await expect(executeCommand(scoped, 's', 'Plugin:Echo', args)).rejects.toThrow('Plugin failed');
    expect(command).toHaveBeenCalledTimes(2);
  });
  it('uses the session model for commands without switching it again', async () => {
    const client = {
      api: { session: { command: async () => undefined } },
      __opencode: { contract: 'v2' },
    } as never;

    await expect(executeCommand(client, 's', 'review', '')).resolves.toBeUndefined();
  });

  it('compacts and generates transient text through the V2 session endpoints', async () => {
    const compact = vi.fn(async () => ({ id: 'compaction' }));
    const generate = vi.fn(async () => ({ text: 'answer' }));
    const client = {
      api: { session: { compact, generate } },
      __opencode: { contract: 'v2' },
    } as never;

    await compactSession(client, 's');
    await expect(generateSessionText(client, 's', 'why?')).resolves.toBe('answer');

    expect(compact).toHaveBeenCalledWith({ sessionID: 's' });
    expect(generate).toHaveBeenCalledWith({ sessionID: 's', prompt: 'why?' });
  });

  it('shares one outstanding newest-page read and pages with the cursor', async () => {
    // A cold transcript read and the diff fallback share one outstanding newest page.
    const [page] = await Promise.all([getSessionMessages(client, 's'), getSessionDiff(client, 's')]);
    expect(messageCalls).toBe(1);
    expect(page.records.length).toBe(20);
    expect(page.records[0].info.id).toBe('m-4280');
    expect(page.records.at(-1)!.info.id).toBe('m-4299');
    expect(page.hasMore).toBe(true);
    expect(page.nextBefore).toBe('20');

    await listSessions(client);
    expect(listCalls).toBe(1);

    await getSessionMessages(client, 's');
    expect(messageCalls).toBe(2);

    const olderPage = await getSessionMessages(client, 's', { before: page.nextBefore });
    expect(messageCalls).toBe(3);
    expect(olderPage.records.length).toBe(20);
    expect(olderPage.records[0].info.id).toBe('m-4260');
    expect(olderPage.records.at(-1)!.info.id).toBe('m-4279');
  });

  it('clamps transcript pages to the native 200-record limit', async () => {
    const limits: number[] = [];
    const previous = h.api;
    h.api = {
      message: {
        list: async ({ limit }: { limit: number }) => {
          limits.push(limit);
          return { data: [], cursor: { next: null } };
        },
      },
    };
    const clampedClient = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
    await getSessionMessages(clampedClient, 's', { limit: 300 });
    h.api = previous;
    expect(limits).toEqual([200]);
  });

  it('treats a short V2 page as the end even though the server returns a next cursor', async () => {
    const previous = h.api;
    h.api = {
      message: {
        list: async () => ({
          data: [
            { id: 'm2', type: 'user', text: 'b', time: { created: 2 } },
            { id: 'm1', type: 'user', text: 'a', time: { created: 1 } },
          ],
          cursor: { next: 'next-id' },
        }),
      },
    };
    const shortClient = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
    const page = await getSessionMessages(shortClient, 's');
    h.api = previous;
    expect(page.records).toHaveLength(2);
    expect(page.hasMore).toBe(false);
    expect(page.nextBefore).toBeUndefined();
  });

  it('pages V1 chronologically through its header cursor', async () => {
    const v1Client: any = { session: { async messages({ limit, before }: any) {
      expect(limit).toBe(20);
      const end = before ? Number(before) : history.length;
      const start = Math.max(0, end - limit);
      return { data: history.slice(start, end).map((m) => ({ info: { id: m.id, role: 'user' }, parts: [] })), response: { headers: new Headers(start ? { 'x-next-cursor': String(start) } : {}) } };
    } } };
    const v1 = await getSessionMessages({ compatibility: v1Client, __opencode: { directory: '/repo' } } as any, 's');
    expect(v1.records.length).toBe(20);
    expect(v1.records[0].info.id).toBe('m-4280');
    expect(v1.records.at(-1)!.info.id).toBe('m-4299');
    expect(v1.nextBefore).toBe('4280');
  });

  it('reads only the active status set for safety polling', async () => {
    await expect(getActiveSessionStatuses(client)).resolves.toEqual({ s: {} });
    await expect(getActiveSessionStatuses({ compatibility: {}, __opencode: { directory: '/repo' } } as never)).resolves.toBeUndefined();
  });

  it('does not report idle when the V2 active-session read fails', async () => {
    const active = vi.spyOn(api.session, 'active').mockRejectedValueOnce(new Error('offline'));
    await expect(listSessions(client)).rejects.toThrow('offline');
    active.mockResolvedValueOnce(undefined as never);
    await expect(listSessions(client)).rejects.toThrow('did not return active sessions');
    active.mockRestore();
  });

  it('lists every V2 session page instead of only the first', async () => {
    const page = (id: string, updated: number, next: string | null) => ({
      data: [{ id, time: { created: 0, updated }, location: { directory: '/repo' } }],
      cursor: { next },
    });
    const cursors: unknown[] = [];
    const previous = h.api;
    h.api = {
      session: {
        list: async ({ cursor }: { cursor?: string }) => {
          cursors.push(cursor);
          const index = cursor ? Number(cursor) : 1;
          return page(`session-${index}`, 12 - index, index < 11 ? String(index + 1) : null);
        },
        active: async () => ({}),
      },
    };
    const pagedClient = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
    const result = await listSessions(pagedClient);
    h.api = previous;
    expect(cursors).toHaveLength(11);
    expect(result.sessions.map((session) => session.id)).toEqual(Array.from({ length: 11 }, (_, index) => `session-${index + 1}`));
    expect(result.statuses['session-11']).toEqual({ type: 'idle' });
  });

  it('stops V2 paging when a page repeats its own cursor or adds nothing', async () => {
    const repeated = [{ id: 'looping', time: { created: 0, updated: 1 }, location: { directory: '/repo' } }];
    let reads = 0;
    const previous = h.api;
    h.api = {
      session: {
        list: async () => { reads += 1; return { data: repeated, cursor: { next: 'same' } }; },
        active: async () => ({}),
      },
    };
    const loopingClient = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
    const result = await listSessions(loopingClient);
    h.api = previous;
    // The first page is kept, the second repeats it, and paging stops there.
    expect(reads).toBe(2);
    expect(Array.from(result.sessions, (session: any) => session.id)).toEqual(['looping']);
  });

  it('discovers active and archived children in one query per parent', async () => {
    const list = vi.fn(async (_input?: { parentID?: string; archived?: boolean; cursor?: string; limit?: number }) => ({
      data: [
        { id: 'active-child', parentID: 'root', time: { created: 0, updated: 2 }, location: { directory: '/repo' } },
        { id: 'archived-child', parentID: 'root', time: { created: 0, updated: 1, archived: 2 }, location: { directory: '/repo' } },
      ],
      cursor: { next: null },
    }));
    const scoped = { __opencode: { contract: 'v2', directory: '/repo' }, api: { session: { list } } } as never;

    const children = await listSessionChildren(scoped, 'root');
    expect(children.map((session) => session.id)).toEqual(['active-child', 'archived-child']);
    expect(list).toHaveBeenCalledExactlyOnceWith({ parentID: 'root', limit: 200 });
    expect(list.mock.calls[0][0]).not.toHaveProperty('archived');
  });

  it('rejects a malformed V2 session list response', async () => {
    const previous = h.api;
    h.api = { session: { list: async () => ({ data: null, cursor: { next: null } }), active: async () => ({}) } };
    const malformedClient = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
    const failure = await listSessions(malformedClient).then(() => undefined, (error: Error) => error);
    h.api = previous;
    expect(failure?.message).toContain('did not return its session list');
  });

  it('bypasses an outstanding transcript read when a rewrite requires a fresh page', async () => {
    const slow = deferred();
    const previous = h.api;
    let reads = 0;
    h.api = {
      message: {
        list: async () => {
          reads += 1;
          return slow.promise;
        },
      },
    };
    try {
      const freshClient = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
      const shared = getSessionMessages(freshClient, 's');
      await Promise.resolve();
      const fresh = getSessionMessages(freshClient, 's', { fresh: true });
      expect(reads).toBe(2);
      slow.resolve({ data: [], cursor: { next: null } });
      await Promise.all([shared, fresh]);
    } finally {
      h.api = previous;
    }
  });

  it('coalesces outstanding reads per client scope and never caches settled ones', async () => {
    const old: any = {}, next: any = {};
    const slow = deferred();
    let reads = 0;
    const read = () => { reads++; return slow.promise as Promise<never[]>; };
    const a = coalesceRead(old, 'messages:s', read);
    const b = coalesceRead(old, 'messages:s', read);
    expect(a).toBe(b);
    const other = coalesceRead(next, 'messages:s', read);
    await Promise.resolve();
    expect(reads).toBe(2);
    slow.resolve([]);
    await Promise.all([a, other]);
    await expect(coalesceRead(old, 'failure', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    await expect(coalesceRead(old, 'failure', async () => 'recovered')).resolves.toBe('recovered');
  });

});

vi.mock('@/shared/contracts/server-url', () => ({ getServerBase: () => ({ origin: 'http://test', pathPrefix: '' }) }));
