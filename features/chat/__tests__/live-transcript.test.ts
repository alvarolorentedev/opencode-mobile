// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import { act, createElement, type PropsWithChildren } from 'react';

import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { ToolPart } from '@/shared/protocol/opencode/types';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import { toTranscriptEntry } from '@/shared/presentation/format/transcript';
import { accentTranscriptMarkdown } from '@/features/chat/model/composer-accent';
import { createAppStore } from '@/runtime/core/store';
import { AppCoreProvider } from '@/runtime/core/context';
import type { AppCore } from '@/runtime/core/create-app-core';
import { createLiveTranscript } from '@/features/chat/services/live-transcript-controller';
import { useLiveTranscriptView } from '@/features/chat/state/use-live-transcript';
import { renderHook } from '../../../tests/helpers/render-hook';
import {
  getLiveTranscriptBuffer,
  liveTranscriptRecord,
  overlayLiveRecords,
  reduceLiveEvent,
  seedLiveMessage,
  userMessageRecord,
  type LiveTranscriptMessage,
} from '@/features/chat/model/live-transcript';

vi.mock('expo-router', () => ({ usePathname: () => '/' }));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' }, Platform: { OS: 'web' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-secure-store', () => ({}));

const store = createAppStore({ settings: { serverUrl: '', username: '', password: '', directory: '' }, chatPreferences: {} as never, controlPlaneUrl: '' });
const wrapper = ({ children }: PropsWithChildren) => createElement(AppCoreProvider, { core: { store } as AppCore }, children);

const DATA_URL = 'data:video/mp4;base64,AAAA';

function apply(previous: LiveTranscriptMessage | undefined, event: Record<string, unknown>) {
  return reduceLiveEvent(previous, event as never);
}

function message(previous: LiveTranscriptMessage | undefined, event: Record<string, unknown>) {
  const result = apply(previous, event);
  if (result.kind !== 'update') throw new Error(`expected update, got ${result.kind}`);
  return result.message;
}

it('paints a batch at 50 ms without writing the live reply or local media to the canonical window', () => {
  vi.useFakeTimers();
  const scopeKey = 'stream-workspace';
  const canonical: Record<string, SessionMessageRecord[]> = {};
  const actions = createLiveTranscript({
    store, clock: Date.now, scopeKey, client: {} as ScopedOpencodeClient, isCurrentClient: () => true,
    readCanonicalSession: (id: string) => canonical[id] ?? [], recordUsageAndTodos: vi.fn(),
  });
  const mounted = renderHook(() => useLiveTranscriptView(scopeKey, undefined, canonical), undefined, wrapper);
  try {
    const url = `data:video/mp4;base64,${'A'.repeat(1024 * 1024)}`;
    act(() => actions.appendUserMessage('s', { id: 'u', createdAt: 10, text: 'look', attachments: [{ url }] }));
    const before = mounted.result.current;
    for (const delta of ['one', ' two', ' three']) {
      expect(actions.applyEvent({ type: 'session.text.delta', created: 11, data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta } })).toBe(true);
    }
    act(() => { vi.advanceTimersByTime(49); });
    expect(mounted.result.current).toBe(before);
    act(() => { vi.advanceTimersByTime(1); });
    expect(mounted.result.current.s[0]).toBe(before.s[0]);
    expect(mounted.result.current.s[1].parts[0]).toMatchObject({ type: 'text', text: 'one two three' });
    expect(canonical).toEqual({});
  } finally {
    mounted.unmount();
    actions.dispose();
    vi.useRealTimers();
  }
});

function controller(scopeKey: string, canonical: Record<string, SessionMessageRecord[]> = {}) {
  const actions = createLiveTranscript({
    store, clock: Date.now, scopeKey, client: {} as ScopedOpencodeClient, isCurrentClient: () => true,
    readCanonicalSession: (id: string) => canonical[id] ?? [], recordUsageAndTodos: vi.fn(),
  });
  actions.appendUserMessage('s', { id: 'u', createdAt: 1, text: 'prompt', attachments: [] });
  return actions;
}

function liveMessage(scopeKey: string, id = 'a') {
  return getLiveTranscriptBuffer(store.getState().transcriptLive, scopeKey).messages.get('s')?.get(id);
}

const startedEvent = (id: string, seq: number, started = 10) => ({
  id, created: started, durable: { seq }, type: 'session.step.started',
  data: { sessionID: 's', assistantMessageID: 'a', started, model: { providerID: 'p', id: 'm' } },
});

describe('live V2 transcript controller', () => {
  it('does not let duplicate terminal events double usage', () => {
    const scopeKey = 'controller-terminal';
    const actions = controller(scopeKey);
    actions.applyEvent(startedEvent('e1', 1) as never);
    const ended = {
      id: 'e2', created: 11, durable: { seq: 2 }, type: 'session.step.ended',
      data: { sessionID: 's', assistantMessageID: 'a', cost: 0.5, finish: 'stop',
        tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 3, write: 4 } }, files: ['a.ts'] },
    };
    expect(actions.applyEvent(ended as never)).toBe(true);
    expect(actions.applyEvent(ended as never)).toBe(true);
    const record = liveTranscriptRecord(liveMessage(scopeKey)!);
    expect(record.parts.find((part) => part.type === 'step-finish')).toMatchObject({
      cost: 0.5, tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 3, write: 4 } },
    });
    actions.settle('s', 'a');
    expect(actions.applyEvent(ended as never)).toBe(true);
    expect(liveMessage(scopeKey)).toBeUndefined();
  });

  it('applies a same-ID retry only when a higher sequence establishes it', () => {
    const scopeKey = 'controller-retry';
    const actions = controller(scopeKey);
    actions.applyEvent(startedEvent('e1', 1) as never);
    actions.applyEvent({
      id: 'e2', created: 11, durable: { seq: 2 }, type: 'session.step.failed',
      data: { sessionID: 's', assistantMessageID: 'a', error: { type: 'SessionError', message: 'boom' } },
    } as never);
    actions.applyEvent({
      id: 'e3', created: 12, durable: { seq: 3 }, type: 'session.retry.scheduled',
      data: { sessionID: 's', assistantMessageID: 'a', attempt: 2, at: 20, error: { message: 'boom' } },
    } as never);
    expect(liveMessage(scopeKey)?.retry?.attempt).toBe(2);

    actions.applyEvent(startedEvent('e1', 1) as never);
    expect(liveMessage(scopeKey)?.retry?.attempt).toBe(2);

    actions.applyEvent(startedEvent('e4', 4, 20) as never);
    expect(liveMessage(scopeKey)?.retry).toBeUndefined();
    actions.applyEvent({
      id: 'e5', created: 21, durable: { seq: 5 }, type: 'session.text.started',
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0 },
    } as never);
    actions.applyEvent({
      id: 'e6', created: 22, durable: { seq: 6 }, type: 'session.text.ended',
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, text: 'retried' },
    } as never);
    expect(liveTranscriptRecord(liveMessage(scopeKey)!).parts[0]).toMatchObject({ type: 'text', text: 'retried' });
  });

  it('distinguishes a retry start on servers without durable sequence metadata', () => {
    const scopeKey = 'controller-no-seq';
    const actions = controller(scopeKey);
    actions.applyEvent({
      type: 'session.step.started',
      data: { sessionID: 's', assistantMessageID: 'a', started: 10, model: { providerID: 'p', id: 'm' } },
    } as never);
    actions.applyEvent({
      type: 'session.step.failed',
      data: { sessionID: 's', assistantMessageID: 'a', error: { message: 'boom' } },
    } as never);
    actions.applyEvent({
      type: 'session.retry.scheduled',
      data: { sessionID: 's', assistantMessageID: 'a', attempt: 2, at: 20, error: { message: 'boom' } },
    } as never);
    expect(liveMessage(scopeKey)?.retry?.attempt).toBe(2);

    actions.applyEvent({
      type: 'session.step.started',
      data: { sessionID: 's', assistantMessageID: 'a', started: 10, model: { providerID: 'p', id: 'm' } },
    } as never);
    expect(liveMessage(scopeKey)?.retry?.attempt).toBe(2);

    actions.applyEvent({
      type: 'session.step.started',
      data: { sessionID: 's', assistantMessageID: 'a', started: 20, model: { providerID: 'p', id: 'm' } },
    } as never);
    expect(liveMessage(scopeKey)?.retry).toBeUndefined();
  });

  it('keeps ended text protection when no tombstone is available', () => {
    const canonical: Record<string, SessionMessageRecord[]> = {
      s: [{
        info: { id: 'a', sessionID: 's', role: 'assistant', time: { created: 10, completed: 11 }, providerID: 'p', modelID: 'm' },
        parts: [{ id: 'a-text-0', sessionID: 's', messageID: 'a', type: 'text', text: 'final' }],
      }],
    };
    const scopeKey = 'controller-ended';
    const actions = controller(scopeKey, canonical);
    expect(actions.applyEvent({
      id: 'late', created: 12, type: 'session.text.delta',
      data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: ' duplicate' },
    } as never)).toBe(true);
    expect(liveMessage(scopeKey)).toBeUndefined();
  });
});

describe('live V2 transcript reducer', () => {
  it('accumulates text deltas and replaces them with the ended text', () => {
    let state = message(undefined, { type: 'session.step.started', created: 10, data: { sessionID: 's', assistantMessageID: 'a', started: 10, model: { providerID: 'p', id: 'm' } } });
    state = message(state, { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: 'Hel' } });
    state = message(state, { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: 'lo' } });
    state = message(state, { type: 'session.text.ended', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, text: 'Hello' } });
    const record = liveTranscriptRecord(state);
    expect(record.info).toMatchObject({ id: 'a', role: 'assistant', providerID: 'p', modelID: 'm' });
    expect(record.parts[0]).toMatchObject({ type: 'text', text: 'Hello' });
  });

  it('tracks tool input, completion content and attachments by tool id', () => {
    let state = message(undefined, { type: 'session.tool.input.started', data: { sessionID: 's', assistantMessageID: 'a', id: 't1', name: 'capture' } });
    state = message(state, { type: 'session.tool.input.ended', data: { sessionID: 's', assistantMessageID: 'a', id: 't1', text: '{"screen":1}' } });
    state = message(state, { type: 'session.tool.success', data: { sessionID: 's', assistantMessageID: 'a', id: 't1', content: [{ type: 'text', text: 'done' }, { type: 'file', uri: DATA_URL, mime: 'video/mp4', name: 'clip.mp4' }] } });
    const record = liveTranscriptRecord(state);
    expect(record.parts[0]).toMatchObject({
      type: 'tool',
      callID: 't1',
      tool: 'capture',
      state: {
        status: 'completed',
        output: 'done\n[file] data:video/mp4;base64,AAAA',
      },
    });
    expect((record.parts[0] as ToolPart).state.status).toBe('completed');
    const completed = record.parts[0] as ToolPart;
    expect(completed.state.status === 'completed' ? completed.state.attachments?.[0].url : undefined).toBe(DATA_URL);
  });

  it('replaces step usage and emits one patch and step-finish part', () => {
    let state = message(undefined, { type: 'session.step.started', data: { sessionID: 's', assistantMessageID: 'a', model: { providerID: 'p', id: 'm' } } });
    state = message(state, { type: 'session.step.ended', data: { sessionID: 's', assistantMessageID: 'a', finish: 'stop', cost: 0.5, tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 3, write: 4 } }, files: ['src/a.ts'] } });
    state = message(state, { type: 'session.step.ended', data: { sessionID: 's', assistantMessageID: 'a', cost: 0.25, tokens: { input: 5, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, files: ['src/b.ts'] } });
    const record = liveTranscriptRecord(state);
    expect(record.parts.find((part) => part.type === 'patch')).toMatchObject({ files: ['src/a.ts', 'src/b.ts'] });
    expect(record.parts.find((part) => part.type === 'step-finish')).toMatchObject({
      cost: 0.25,
      tokens: { input: 5, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    });
  });

  it('shows retry and error state without a fetch', () => {
    let state = message(undefined, { type: 'session.step.started', data: { sessionID: 's', assistantMessageID: 'a', model: { providerID: 'p', id: 'm' } } });
    state = message(state, { type: 'session.retry.scheduled', data: { sessionID: 's', assistantMessageID: 'a', attempt: 2, at: 1, error: { message: 'overloaded' } } });
    state = message(state, { type: 'session.step.failed', data: { sessionID: 's', assistantMessageID: 'a', error: { type: 'ProviderError', message: 'boom' } } });
    const record = liveTranscriptRecord(state);
    expect(record.parts.find((part) => part.type === 'retry')).toMatchObject({ attempt: 2, error: { data: { message: 'overloaded' } } });
    expect(record.info.role === 'assistant' ? record.info.error?.data?.message : undefined).toBe('boom');
  });

  it('overlays a live message over a page that landed mid-turn', () => {
    const page = [{ info: { id: 'a', sessionID: 's', role: 'assistant' as const, time: { created: 5 }, providerID: 'p', modelID: 'm' }, parts: [{ id: 'a-0', sessionID: 's', messageID: 'a', type: 'text' as const, text: 'old' }] }];
    let state = message(undefined, { type: 'session.text.started', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0 } });
    state = message(state, { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: 'new' } });
    const next = overlayLiveRecords(page, [state]);
    expect(next[0].parts[0]).toMatchObject({ type: 'text', text: 'new' });
  });

  it('seeds from a painted record so later deltas append to it', () => {
    const painted = {
      info: { id: 'a', sessionID: 's', role: 'assistant' as const, time: { created: 5 }, providerID: 'p', modelID: 'm' },
      parts: [{ id: 'a-0', sessionID: 's', messageID: 'a', type: 'text' as const, text: 'Hello ' }],
    };
    let state = seedLiveMessage(painted);
    state = message(state, { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: 'world' } });
    expect(liveTranscriptRecord(state).parts[0]).toMatchObject({ type: 'text', text: 'Hello world' });
  });

  it('does not reopen a finalized text part without a new attempt', () => {
    const painted = {
      info: { id: 'a', sessionID: 's', role: 'assistant' as const, time: { created: 5, completed: 6 }, providerID: 'p', modelID: 'm' },
      parts: [{ id: 'a-text-0', sessionID: 's', messageID: 'a', type: 'text' as const, text: 'final' }],
    };
    const state = seedLiveMessage(painted);
    expect(apply(state, { type: 'session.text.started', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0 } }).kind).toBe('consumed');
    expect(apply(state, { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 0, delta: ' late' } }).kind).toBe('consumed');
  });

  it('seeds text ordinals independently of tools and reasoning', () => {
    const tool: ToolPart = {
      id: 'a-tool', sessionID: 's', messageID: 'a', type: 'tool', callID: 't1', tool: 'bash',
      state: { status: 'running', input: { command: 'ls' }, title: 'bash' },
    };
    const painted = {
      info: { id: 'a', sessionID: 's', role: 'assistant' as const, time: { created: 5 }, providerID: 'p', modelID: 'm' },
      parts: [
        { id: 'a-text-0', sessionID: 's', messageID: 'a', type: 'text' as const, text: 'first' },
        tool,
        { id: 'a-text-1', sessionID: 's', messageID: 'a', type: 'text' as const, text: 'second' },
      ],
    };
    let state = seedLiveMessage(painted);
    state = message(state, { type: 'session.text.delta', data: { sessionID: 's', assistantMessageID: 'a', ordinal: 1, delta: ' updated' } });
    const parts = liveTranscriptRecord(state).parts;
    expect(parts.filter((part) => part.type === 'text').map((part) => part.text)).toEqual(['first', 'second updated']);
    expect(parts.map((part) => part.type === 'tool' ? 'tool' : part.type === 'text' ? part.text : part.type)).toEqual(['first', 'tool', 'second updated']);
  });

  it('preserves tables, inline code and multiple text parts exactly', () => {
    const table = '| API | Path |\n| --- | --- |\n| `mcp.disconnect` | `POST /api/experimental/mcp/:server/disconnect` |';
    const tail = 'Use `npm run typecheck` and @general';
    const record = {
      info: { id: 'a', sessionID: 's', role: 'assistant' as const, time: { created: 1 }, providerID: 'p', modelID: 'm' },
      parts: [
        { id: 'a-text-0', sessionID: 's', messageID: 'a', type: 'text' as const, text: table },
        {
          id: 'a-tool', sessionID: 's', messageID: 'a', type: 'tool' as const, callID: 't1', tool: 'bash',
          state: { status: 'running' as const, input: { command: 'ls' }, title: 'bash' },
        },
        { id: 'a-text-1', sessionID: 's', messageID: 'a', type: 'text' as const, text: tail },
      ],
    };
    const entry = toTranscriptEntry(record);
    expect(entry.text).toBe(`${table}\n\n${tail}`);
    expect(accentTranscriptMarkdown(entry.text)).toContain('`mcp.disconnect`');
    expect(accentTranscriptMarkdown(entry.text)).toContain('[@general](mention://x)');
  });

  it('consumes usage updates and rejects unmodelled rows', () => {
    expect(apply(undefined, { type: 'session.usage.updated', data: { sessionID: 's', cost: 1 } }).kind).toBe('consumed');
    expect(apply(undefined, { type: 'session.synthetic', data: { sessionID: 's', text: 'notice' } }).kind).toBe('unsupported');
  });

  it('builds the optimistic user record with its attachments', () => {
    const record = userMessageRecord({ id: 'u', sessionID: 's', text: 'look', createdAt: 1, attachments: [{ url: DATA_URL, mime: 'video/mp4', filename: 'clip.mp4' }] });
    expect(record.info).toMatchObject({ id: 'u', role: 'user' });
    expect(record.parts).toEqual([
      { id: 'u-text-0', sessionID: 's', messageID: 'u', type: 'text', text: 'look' },
      { id: 'u-file-0', sessionID: 's', messageID: 'u', type: 'file', url: DATA_URL, mime: 'video/mp4', filename: 'clip.mp4' },
    ]);
  });
});
