// @vitest-environment happy-dom

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { PendingPermissionRequest, PendingQuestionRequest } from '@/shared/protocol/opencode/client';
import { renderHook } from '../../../tests/helpers/render-hook';

const runtime = vi.hoisted(() => ({
  state: { conversation: { scope: { readbackQueue: ['Hello from the assistant'] } } } as {
    conversation: Record<string, { readbackQueue: string[] }>;
  },
}));
const voice = vi.hoisted(() => ({
  speakText: vi.fn(async () => true),
  stopSpeaking: vi.fn(async () => undefined),
}));
const input = vi.hoisted(() => ({ pauseInput: vi.fn(async () => undefined), resumeInput: vi.fn() }));

vi.mock('@/runtime/core', () => ({
  useAppCore: () => ({
    store: {
      getState: () => runtime.state,
      setConversationValue: (scope: string, key: string, value: unknown) => {
        runtime.state.conversation[scope] = { ...runtime.state.conversation[scope], [key]: value };
      },
    },
  }),
  useAppStore: (selector: (state: typeof runtime.state) => unknown) => selector(runtime.state),
}));
vi.mock('@/shared/platform/voice/speech-output', () => voice);
vi.mock('@/shared/platform/voice/speech-config', () => ({ getSpeechPlayback: () => ({ engine: 'system' }) }));
vi.mock('@/shared/platform/voice/working-sound', () => ({ stopWorkingSoundAsync: vi.fn(async () => undefined) }));

const { useConversationPlayback } = await import('@/features/voice/state/conversation/use-conversation-playback');

const permission: PendingPermissionRequest = { id: 'p1', sessionID: 'session', permission: 'bash', patterns: [], always: [], metadata: {} };
const question: PendingQuestionRequest = { id: 'q1', sessionID: 'session', questions: [] };

function props(pending: {
  permissions?: Record<string, PendingPermissionRequest[]>;
  questions?: Record<string, PendingQuestionRequest[]>;
  readbackPhase?: 'idle' | 'waiting' | 'speaking';
} = {}) {
  return {
    scopeKey: 'scope',
    active: true,
    chatPreferences: defaultChatPreferences,
    conversationSessionId: 'session',
    inputPhase: 'armed' as const,
    readbackPhase: pending.readbackPhase ?? 'waiting',
    pendingInteractionCount: (pending.permissions?.session?.length ?? 0) + (pending.questions?.session?.length ?? 0),
    sessionStatuses: {},
    sendingState: { active: false },
    getConversationAssistantEntries: () => [],
    assistantReplyBaselineIdRef: { current: undefined },
    canRead: () => true,
    pauseInput: input.pauseInput,
    resumeInput: input.resumeInput,
    setReadbackPhase: vi.fn(),
    setConversationFeedback: vi.fn(),
    setConversationFeedbackAction: vi.fn(),
    turnSequence: 0,
    inputBusy: false,
    wakePhraseRequired: true,
  };
}

beforeEach(() => {
  runtime.state = { conversation: { scope: { readbackQueue: ['Hello from the assistant'] } } };
  vi.clearAllMocks();
});

describe('conversation playback during pending interactions', () => {
  it('pauses input instead of ending the conversation and resumes readback after the request settles', async () => {
    const view = renderHook(useConversationPlayback, props({ permissions: { session: [permission] } }));
    expect(input.pauseInput).toHaveBeenCalledOnce();
    expect(voice.speakText).not.toHaveBeenCalled();

    await act(async () => {
      view.rerender(props());
    });

    await vi.waitFor(() => expect(voice.speakText).toHaveBeenCalledOnce());
    expect(voice.speakText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello from the assistant' }));
    expect(input.resumeInput).not.toHaveBeenCalled();
  });

  it('resumes listening when a pending request settles without queued readback', async () => {
    runtime.state.conversation.scope.readbackQueue = [];
    const view = renderHook(useConversationPlayback, props({ permissions: { session: [permission] } }));
    expect(input.pauseInput).toHaveBeenCalledOnce();

    view.rerender(props());
    expect(input.resumeInput).toHaveBeenCalledOnce();
  });

  it('stops an in-flight utterance without ending conversation mode', () => {
    renderHook(useConversationPlayback, props({ readbackPhase: 'speaking', questions: { session: [question] } }));
    expect(voice.stopSpeaking).toHaveBeenCalled();
    expect(input.pauseInput).toHaveBeenCalled();
  });
});
