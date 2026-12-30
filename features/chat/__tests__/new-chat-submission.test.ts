// @vitest-environment happy-dom

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Session } from '@/shared/protocol/opencode/types';
import type { ModelOption } from '@/shared/contracts/model-options';
import { getConnectionUiScope } from '@/shared/contracts/connection-scope';
import type { PromptAttachment, PromptContextItem } from '@/shared/protocol/opencode/prompt-inbox';
import { renderHook } from '../../../tests/helpers/render-hook';
import { useNewChatSubmission } from '../ui/use-new-chat-submission';

vi.mock('react-native', () => ({ Keyboard: { dismiss: vi.fn() } }));

const session = { id: 'ses_new', title: '', time: { created: 1, updated: 1 } } as Session;
const model: ModelOption = {
  id: 'openai/gpt', label: 'GPT', providerID: 'openai', providerLabel: 'OpenAI', modelID: 'gpt',
  variants: [{ id: 'high' }], supportsReasoning: true, supportsAttachments: false, inputModalities: ['text'],
  supportsToolCalls: true, contextLimit: 1000, outputLimit: 100,
};
const attachments: PromptAttachment[] = [{ uri: 'data:text/plain;base64,YQ==', filename: 'a.txt' }];
const context: PromptContextItem[] = [{ kind: 'agent', name: 'general', token: '@general' }];
const destination = {
  connectionId: 'server', project: { path: '/repo', label: 'repo' },
  checkout: { kind: 'existing' as const, directory: '/repo', label: 'Main', isMain: true },
};
const connection = {
  id: 'server', name: 'Server', enabled: true, projects: ['/repo'], preferences: {}, authRevision: 3,
  settings: { serverUrl: 'http://server', username: '', password: '', directory: '/repo' },
};

beforeEach(() => { vi.clearAllMocks(); });

function mount(overrides: Partial<Parameters<typeof useNewChatSubmission>[0]> = {}) {
  const createChat = vi.fn<Parameters<typeof useNewChatSubmission>[0]['createChat']>(async () => session);
  const createChatInWorktree = vi.fn<Parameters<typeof useNewChatSubmission>[0]['createChatInWorktree']>(async () => ({
    session, checkout: { directory: '/checkout', name: 'feature' },
  }));
  const onBusyChange = vi.fn();
  const onDestinationChange = vi.fn();
  const onCreated = vi.fn();
  const input: Parameters<typeof useNewChatSubmission>[0] = {
    connectionId: 'server', projectPath: '/repo', checkout: destination.checkout, destination, connection,
    draft: '/review src', attachments, context, agent: 'build', selectedModel: model, model: { id: model.id, variant: 'high' },
    unattended: true, canSend: true, createChat, createChatInWorktree, onBusyChange, onDestinationChange, onCreated,
    t: (key) => key,
    ...overrides,
  };
  const runtime = renderHook(useNewChatSubmission, input);
  return { runtime, createChat, createChatInWorktree, onBusyChange, onDestinationChange, onCreated, input };
}

describe('new chat submission', () => {
  it('applies Unattended, agent, model variant, draft, attachments and context to an existing checkout', async () => {
    const h = mount({ checkout: { kind: 'existing', directory: '/worktree', label: 'feature', isMain: false } });
    await act(async () => { await h.runtime.result.current.send(); });
    expect(h.createChat).toHaveBeenCalledWith(
      { connectionId: 'server', projectPath: '/worktree' },
      { agent: 'build', model: { providerID: 'openai', id: 'gpt', variant: 'high' }, unattended: true },
    );
    expect(h.onCreated).toHaveBeenCalledWith({
      connectionId: 'server', projectPath: '/worktree', scope: getConnectionUiScope(connection.settings), authRevision: 3,
      sessionId: 'ses_new', draft: '/review src', attachments, context,
    });
    expect(h.onBusyChange.mock.calls).toEqual([['chat'], [undefined]]);
    expect(h.runtime.result.current.error).toBeUndefined();
  });

  it('creates a new worktree with the same staged configuration and reports its checkout', async () => {
    const newCheckout = { kind: 'new' as const, name: ' feature ' };
    const h = mount({ checkout: newCheckout, destination: { ...destination, checkout: newCheckout } });
    await act(async () => { await h.runtime.result.current.send(); });
    expect(h.createChatInWorktree).toHaveBeenCalledWith({
      connectionId: 'server', projectRoot: '/repo', name: 'feature',
      config: { agent: 'build', model: { providerID: 'openai', id: 'gpt', variant: 'high' }, unattended: true },
    });
    expect(h.onCreated).toHaveBeenCalledWith(expect.objectContaining({
      projectPath: '/checkout', sessionId: 'ses_new', draft: '/review src', attachments, context,
    }));
  });

  it('does not enable Unattended unless it was explicitly staged', async () => {
    const h = mount({ unattended: undefined });
    await act(async () => { await h.runtime.result.current.send(); });
    expect(h.createChat).toHaveBeenCalledWith(
      { connectionId: 'server', projectPath: '/repo' },
      { agent: 'build', model: { providerID: 'openai', id: 'gpt', variant: 'high' } },
    );
    expect(h.createChat.mock.calls[0][1]).not.toHaveProperty('unattended');
  });

  it('reports a configuration failure and keeps the draft unpublished', async () => {
    const h = mount();
    h.createChat.mockRejectedValueOnce(new Error('The server did not confirm the new session permissions.'));
    await act(async () => { await h.runtime.result.current.send(); });
    expect(h.runtime.result.current.error).toBe('The server did not confirm the new session permissions.');
    expect(h.onCreated).not.toHaveBeenCalled();
    expect(h.onBusyChange.mock.calls).toEqual([['chat'], [undefined]]);
    expect(h.input.draft).toBe('/review src');
    expect(h.input.context).toEqual(context);
  });

  it('keeps retry destination and feedback when a new worktree chat fails after checkout creation', async () => {
    const newCheckout = { kind: 'new' as const, name: 'feature' };
    const h = mount({ checkout: newCheckout, destination: { ...destination, checkout: newCheckout } });
    h.createChatInWorktree.mockResolvedValueOnce({
      checkout: { directory: '/checkout', name: 'feature' },
      error: 'The server did not confirm the new session permissions.',
    });
    await act(async () => { await h.runtime.result.current.send(); });
    expect(h.onDestinationChange).toHaveBeenCalledWith(
      { ...destination, checkout: { kind: 'existing', directory: '/checkout', label: 'feature', isMain: false } },
      '/checkout',
    );
    expect(h.onCreated).not.toHaveBeenCalled();
    expect(h.runtime.result.current.notice).toBe('chat:newChat.worktreeCreatedChatFailed');
    expect(h.runtime.result.current.error).toBe('The server did not confirm the new session permissions.');
  });
});
