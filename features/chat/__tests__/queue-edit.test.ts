// @vitest-environment happy-dom

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useChatComposerNotices } from '@/features/chat/ui/use-chat-composer-notices';
import type { PromptAttachment, PromptContextItem, PromptQuote } from '@/shared/protocol/opencode/prompt-inbox';
import { renderHook } from '../../../tests/helpers/render-hook';

const prompt = {
  id: 'm1', sessionId: 'a', text: 'queued text', createdAt: 1, attachments: [], delivery: 'queue' as const, state: 'waiting' as const,
};
const attachment: PromptAttachment = { uri: 'data:text/plain;base64,aGVsbG8=', mime: 'text/plain', filename: 'notes.txt' };
const quote: PromptQuote = { id: 'q1', text: 'quoted', createdAt: 1, sessionId: 'a' } as PromptQuote;
const context: PromptContextItem[] = [{ kind: 'file', path: '/src/a.ts', token: '@src/a.ts' }];

function mount(overrides: Partial<Parameters<typeof useChatComposerNotices>[0]> = {}) {
  const inputRef = { current: { draft: '', attachments: [] as PromptAttachment[], context: [] as PromptContextItem[], quotes: [] as PromptQuote[] } };
  const setDraft = vi.fn((value: string) => { inputRef.current.draft = value; });
  const setAttachments = vi.fn((value: PromptAttachment[]) => { inputRef.current.attachments = value; });
  const setContext = vi.fn((value: PromptContextItem[]) => { inputRef.current.context = value; });
  const setQuotes = vi.fn((value: PromptQuote[]) => { inputRef.current.quotes = value; });
  const retainRecovered = vi.fn();
  const props = {
    cancelPrompt: vi.fn(async () => ({
      sessionID: 'a',
      parts: [{ type: 'text' as const, text: 'queued text' }, { type: 'file' as const, url: attachment.uri, mime: attachment.mime ?? 'text/plain', filename: attachment.filename }],
      context,
      quotes: [quote],
    })),
    currentSessionId: 'a',
    inputRef,
    isCurrent: () => true,
    retainRecovered,
    revertSession: vi.fn(async () => undefined),
    setAttachments,
    setContext,
    setDraft,
    setQuotes,
    transcript: [],
    unrevertSession: vi.fn(async () => undefined),
    ...overrides,
  };
  const runtime = renderHook(useChatComposerNotices, props);
  return { runtime, inputRef, props, setDraft, setAttachments, setContext, setQuotes, retainRecovered };
}

describe('queued prompt editing', () => {
  it('does not cancel when the composer already holds work', async () => {
    const { runtime, inputRef, props } = mount();
    inputRef.current.draft = 'my newer draft';
    await expect(act(() => runtime.result.current.handleEditPendingPrompt(prompt))).resolves.toBe('blocked');
    expect(props.cancelPrompt).not.toHaveBeenCalled();
  });

  it('restores text, attachments, context and quotes only after cancellation', async () => {
    const { runtime, inputRef, setDraft, setAttachments, setContext, setQuotes } = mount();
    const result = await act(() => runtime.result.current.handleEditPendingPrompt(prompt));
    expect(result).toBe('restored');
    expect(setDraft).toHaveBeenCalledWith('queued text');
    expect(setAttachments).toHaveBeenCalledWith([attachment]);
    expect(setContext).toHaveBeenCalledWith(context);
    expect(setQuotes).toHaveBeenCalledWith([quote]);
    expect(inputRef.current.quotes).toEqual([quote]);
  });

  it('keeps recovered input in the original chat draft when the user changes sessions', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<NonNullable<Parameters<typeof useChatComposerNotices>[0]['cancelPrompt']>>>>();
    let session = 'a';
    const { runtime, retainRecovered, setDraft } = mount({
      cancelPrompt: vi.fn(() => pending.promise),
      capture: () => ({ belongsHere: (target?: string) => target === session }),
    });
    const editing = act(() => runtime.result.current.handleEditPendingPrompt(prompt));
    session = 'b';
    await act(async () => { pending.resolve({ sessionID: 'a', parts: [{ type: 'text' as const, text: 'queued text' }], context, quotes: [quote] }); });
    await expect(editing).resolves.toBe('retained');
    expect(retainRecovered).toHaveBeenCalledWith('a', expect.objectContaining({ draft: 'queued text', context, quotes: [quote] }));
    expect(setDraft).not.toHaveBeenCalled();
  });

  it('retains the recovered prompt without changing a newer draft', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<NonNullable<Parameters<typeof useChatComposerNotices>[0]['cancelPrompt']>>>>();
    const { runtime, inputRef, setDraft, retainRecovered } = mount({ cancelPrompt: vi.fn(() => pending.promise) });
    const editing = act(() => runtime.result.current.handleEditPendingPrompt(prompt));
    inputRef.current.draft = 'newer text';
    pending.resolve({ sessionID: 'a', parts: [{ type: 'text' as const, text: 'queued text' }] });
    await expect(editing).resolves.toBe('retained');
    expect(retainRecovered).toHaveBeenCalledWith('a', expect.objectContaining({ draft: 'queued text' }));
    expect(setDraft).not.toHaveBeenCalled();
    expect(inputRef.current.draft).toBe('newer text');
  });

  it('does not restore anything when the prompt was delivered instead of cancelled', async () => {
    const { runtime, setDraft, setAttachments, retainRecovered } = mount({ cancelPrompt: vi.fn(async () => undefined) });
    await expect(act(() => runtime.result.current.handleEditPendingPrompt(prompt))).resolves.toBe('empty');
    expect(setDraft).not.toHaveBeenCalled();
    expect(setAttachments).not.toHaveBeenCalled();
    expect(retainRecovered).not.toHaveBeenCalled();
  });

  it('leaves the queued prompt untouched when cancellation fails', async () => {
    const { runtime, setDraft } = mount({ cancelPrompt: vi.fn(async () => { throw new Error('failed'); }) });
    await expect(act(() => runtime.result.current.handleEditPendingPrompt(prompt))).rejects.toThrow('failed');
    expect(setDraft).not.toHaveBeenCalled();
  });
});

  it('retains a rejected prompt when a newer draft owns the composer', async () => {
    const rejected = { ...prompt, state: 'rejected' as const };
    const { runtime, inputRef, retainRecovered, setDraft } = mount();
    inputRef.current.draft = 'newer text';
    await act(() => runtime.result.current.handleCancelPendingPrompt(rejected));
    expect(retainRecovered).toHaveBeenCalledWith('a', expect.objectContaining({ draft: 'queued text' }));
    expect(setDraft).not.toHaveBeenCalled();
    expect(inputRef.current.draft).toBe('newer text');
  });

  it('retains the prompt when the connection changes during cancellation', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<NonNullable<Parameters<typeof useChatComposerNotices>[0]['cancelPrompt']>>>>();
    let current = true;
    const { runtime, inputRef, retainRecovered, setDraft } = mount({ cancelPrompt: vi.fn(() => pending.promise), isCurrent: () => current });
    const editing = act(() => runtime.result.current.handleEditPendingPrompt(prompt));
    current = false;
    pending.resolve({ sessionID: 'a', parts: [{ type: 'text' as const, text: 'queued text' }] });
    await expect(editing).resolves.toBe('retained');
    expect(retainRecovered).toHaveBeenCalledWith('a', expect.objectContaining({ draft: 'queued text' }));
    expect(setDraft).not.toHaveBeenCalled();
    expect(inputRef.current.draft).toBe('');
  });
