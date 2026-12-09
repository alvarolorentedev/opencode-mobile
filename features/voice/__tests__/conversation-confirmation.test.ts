// @vitest-environment happy-dom

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useConversationConfirmation } from '@/features/voice/state/conversation/use-conversation-confirmation';
import { defaultChatPreferences, type ChatPreferences } from '@/shared/preferences/opencode-preferences';
import { connectionViewProbe } from '../../../tests/helpers/connection-view-probe';
import { controlledClock, deferred, settleReact } from '../../../tests/helpers/controlled-clock';
import { renderHook } from '../../../tests/helpers/render-hook';

const { speakText } = vi.hoisted(() => ({ speakText: vi.fn() }));
vi.mock('@/shared/platform/voice/speech-output', () => ({
  speakText, stopSpeaking: async () => undefined,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-router', () => ({ usePathname: () => '/' }));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en-US' }] }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-file-system', () => ({}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

let clock: ReturnType<typeof controlledClock>;
beforeEach(() => { clock = controlledClock(); });

async function confirmationHarness(overrides: Partial<ChatPreferences> = {}, interactionPending = false) {
  let speechOptions: any;
  const submitCommand = vi.fn();
  const retryCommand = vi.fn(async () => true);
  const rearmConversation = vi.fn(async () => undefined);
  const startSystemConfirmation = vi.fn(async () => true);
  const startLocalConfirmation = vi.fn(async () => true);
  const stopLocalConfirmation = vi.fn(async (): Promise<void> => undefined);
  const stopSystemInput = vi.fn();
  const phaseRef: { current: import('@/features/voice/model/types').ConversationPhase } = { current: 'off' };
  speakText.mockReset().mockImplementation(async (options: typeof speechOptions) => {
    speechOptions = options;
    options.onStart();
    return true;
  });

  const preferences: ChatPreferences = {
    ...defaultChatPreferences,
    confirmVoiceCommands: true,
    localTtsPackId: undefined,
    localTtsSpeakerId: 0,
    speechLocale: 'en-US',
    speechRate: 1,
    speechVoiceId: undefined,
    ttsEngine: 'system',
    ...overrides,
  };

  const options = {
    scopeKey: 'confirmation-test-workspace',
    chatPreferences: preferences,
    connectionStatus: 'connected' as const,
    conversationSessionId: 'session-1',
    interactionPending,
    rearmConversation,
    retryCommand,
    setConversationFeedback: vi.fn(),
    setConversationFeedbackAction: vi.fn(),
    setConversationLatestHeardText: vi.fn(),
    setConversationPhase: (value: any) => { phaseRef.current = typeof value === 'function' ? value(phaseRef.current) : value; },
    startLocalConfirmation,
    startSystemConfirmation,
    stopLocalConfirmation,
    stopSystemInput,
    submitCommand,
  };
  const runtime = renderHook(useConversationConfirmation, options, connectionViewProbe({} as never));
  await settleReact();

  const beginToListening = async (source: 'system' | 'local' = 'system') => {
    let began = false;
    act(() => { began = runtime.result.current.begin('Refactor the login component', source); });
    expect(began).toBe(true);
    await settleReact();
    await clock.advance(120);
    await settleReact();
    expect(speechOptions).toBeDefined();
    act(() => { speechOptions.onDone(); });
    await settleReact();
    await clock.advance(300);
    await settleReact();
    if (source === 'local') expect(startLocalConfirmation).toHaveBeenCalledOnce();
    else expect(startSystemConfirmation).toHaveBeenCalledOnce();
  };

  return {
    unmount: runtime.unmount,
    rerender: (pending: boolean) => runtime.rerender({ ...options, interactionPending: pending }),
    get value() { return runtime.result.current; },
    begin(command: string, source: 'system' | 'local', target?: { sessionId: string; title: string }) {
      let began = false;
      act(() => { began = runtime.result.current.begin(command, source, target); });
      return began;
    },
    beginToListening,
    rearmConversation,
    retryCommand,
    speechOptions: () => speechOptions,
    startLocalConfirmation,
    startSystemConfirmation,
    stopLocalConfirmation,
    submitCommand,
  };
}

describe('voice command confirmation', () => {
  it('waits for TTS and the echo guard before listening, then submits only confirmed text', async () => {
    const view = await confirmationHarness();
    await view.beginToListening();
    expect(view.value.confirmation?.phase).toBe('listening');
    expect(view.submitCommand).not.toHaveBeenCalled();

    // An interim "yes" is not a confirmation.
    act(() => { view.value.handleResult('yes', false); });
    expect(view.submitCommand).not.toHaveBeenCalled();
    act(() => { view.value.handleResult('yes', true); });
    await settleReact();
    expect(view.submitCommand).toHaveBeenCalledOnce();
    expect(view.submitCommand).toHaveBeenCalledWith('Refactor the login component');
  });

  it('uses the selected local recognizer for local confirmation', async () => {
    const view = await confirmationHarness();
    await view.beginToListening('local');
    expect(view.startLocalConfirmation).toHaveBeenCalledOnce();
    act(() => { view.value.handleResult('yes', true); });
    await settleReact();
    expect(view.submitCommand).toHaveBeenCalledWith('Refactor the login component');
  });

  it('keeps the retained command when a pending request cancels recognition startup', async () => {
    const view = await confirmationHarness();
    let resolveStart: (started: boolean) => void = () => undefined;
    view.startSystemConfirmation.mockImplementation(() => new Promise<boolean>((resolve) => { resolveStart = resolve; }));
    await view.beginToListening();

    view.rerender(true);
    resolveStart(false);
    await settleReact();

    expect(view.value.confirmation).toBeDefined();
    expect(view.value.confirmation?.phase).not.toBe('expired');
  });

  it('keeps the delegated session identity through confirmation', async () => {
    const view = await confirmationHarness();
    expect(view.begin('Investigate the auth failures', 'system', { sessionId: 'session-2', title: 'Backend' })).toBe(true);
    await settleReact();
    expect(view.value.confirmation?.targetTitle).toBe('Backend');
    act(() => { view.value.confirmation?.actions.confirm(); });
    expect(view.submitCommand).toHaveBeenCalledOnce();
    expect(view.submitCommand).toHaveBeenCalledWith('Investigate the auth failures', { sessionId: 'session-2', title: 'Backend' });
  });

  it('does not act on recognition while the prompt is still speaking', async () => {
    const view = await confirmationHarness();
    expect(view.begin('Run tests', 'system')).toBe(true);
    await settleReact();
    act(() => { view.value.handleResult('yes', true); });
    expect(view.submitCommand).not.toHaveBeenCalled();
  });

  it('treats extra words as ambiguous and times out without submitting', async () => {
    const view = await confirmationHarness();
    await view.beginToListening();
    act(() => { view.value.handleResult('yes but change it', true); });
    await settleReact();
    expect(view.submitCommand).not.toHaveBeenCalled();
    expect(view.value.confirmation?.phase).toBe('listening');
    await clock.advance(300);
    await settleReact();
    act(() => { view.value.handleResult('still not sure', true); });
    await settleReact();
    expect(view.value.confirmation?.phase).toBe('expired');
    expect(view.submitCommand).not.toHaveBeenCalled();
  });

  it('supports retry, edit and cancel without leaking a submission', async () => {
    const retryView = await confirmationHarness();
    await retryView.beginToListening();
    act(() => { retryView.value.confirmation?.actions.retry(); });
    await settleReact();
    expect(retryView.value.confirmation).toBeUndefined();
    expect(retryView.retryCommand).toHaveBeenCalledOnce();
    expect(retryView.submitCommand).not.toHaveBeenCalled();
    retryView.unmount();

    const editView = await confirmationHarness();
    await editView.beginToListening();
    act(() => { editView.value.confirmation?.actions.edit(); });
    await settleReact();
    expect(editView.value.confirmation?.phase).toBe('editing');
    act(() => { editView.value.confirmation?.actions.confirm('Refactor the sign-in component'); });
    await settleReact();
    expect(editView.submitCommand).toHaveBeenCalledWith('Refactor the sign-in component');
    editView.unmount();

    const cancelView = await confirmationHarness();
    await cancelView.beginToListening();
    act(() => { cancelView.value.confirmation?.actions.cancel(); });
    await settleReact();
    expect(cancelView.value.confirmation).toBeUndefined();
    expect(cancelView.rearmConversation).toHaveBeenCalledOnce();
    expect(cancelView.submitCommand).not.toHaveBeenCalled();
  });

  it('keeps the retained confirmation when retry is tapped during a pending request', async () => {
    for (const source of ['system', 'local'] as const) {
      const view = await confirmationHarness();
      await view.beginToListening(source);
      view.rerender(true);
      await settleReact();

      act(() => { view.value.confirmation?.actions.retry(); });
      await settleReact();
      expect(view.value.confirmation?.text).toBe('Refactor the login component');
      expect(view.retryCommand).not.toHaveBeenCalled();

      // Once the request settles the same prompt can retry normally.
      view.rerender(false);
      await settleReact();
      act(() => { view.value.confirmation?.actions.retry(); });
      await settleReact();
      expect(view.value.confirmation).toBeUndefined();
      expect(view.retryCommand).toHaveBeenCalledOnce();
      view.unmount();
    }
  });

  it('keeps a deferred retry from discarding an edit and restarting capture', async () => {
    const view = await confirmationHarness();
    await view.beginToListening();
    const stop = deferred<void>();
    view.stopLocalConfirmation.mockImplementation(() => stop.promise);

    act(() => { view.value.confirmation?.actions.retry(); });
    await settleReact();
    act(() => { view.value.confirmation?.actions.edit(); });
    await settleReact();
    stop.resolve();
    await settleReact();

    expect(view.value.confirmation?.phase).toBe('editing');
    expect(view.value.confirmation?.text).toBe('Refactor the login component');
    expect(view.retryCommand).not.toHaveBeenCalled();
    expect(view.startSystemConfirmation).toHaveBeenCalledOnce();
  });

  it.each(['system', 'local'] as const)(
    'retries exactly once when a %s confirmation startup is superseded during teardown',
    async (source) => {
      const view = await confirmationHarness();
      const startup = deferred<boolean>();
      if (source === 'local') view.startLocalConfirmation.mockImplementation(() => startup.promise);
      else view.startSystemConfirmation.mockImplementation(() => startup.promise);
      await view.beginToListening(source);

      const teardown = deferred<void>();
      view.stopLocalConfirmation.mockImplementation(() => teardown.promise);
      act(() => { view.value.confirmation?.actions.retry(); });
      await settleReact();

      // The old startup returns false while Retry still awaits teardown; it must
      // not expire the record Retry owns.
      startup.resolve(false);
      await settleReact();
      expect(view.value.confirmation?.phase).not.toBe('expired');
      expect(view.retryCommand).not.toHaveBeenCalled();

      teardown.resolve();
      await settleReact();
      expect(view.value.confirmation).toBeUndefined();
      expect(view.retryCommand).toHaveBeenCalledOnce();
      const starts = source === 'local' ? view.startLocalConfirmation : view.startSystemConfirmation;
      expect(starts).toHaveBeenCalledOnce();
    },
  );

  it.each(['system', 'local'] as const)(
    'does not arm timers when a %s startup completes after Retry supersedes it',
    async (source) => {
      const view = await confirmationHarness();
      const startup = deferred<boolean>();
      if (source === 'local') view.startLocalConfirmation.mockImplementation(() => startup.promise);
      else view.startSystemConfirmation.mockImplementation(() => startup.promise);
      await view.beginToListening(source);

      const teardown = deferred<void>();
      view.stopLocalConfirmation.mockImplementation(() => teardown.promise);
      act(() => { view.value.confirmation?.actions.retry(); });
      await settleReact();

      startup.resolve(true);
      await settleReact();
      expect(clock.countTimers(15000)).toBe(0);

      teardown.resolve();
      await settleReact();
      expect(view.retryCommand).toHaveBeenCalledOnce();
    },
  );

  it.each(['system', 'local'] as const)(
    'does not stop the new capture when a %s startup completes after Retry',
    async (source) => {
      const view = await confirmationHarness();
      const startup = deferred<boolean>();
      if (source === 'local') view.startLocalConfirmation.mockImplementation(() => startup.promise);
      else view.startSystemConfirmation.mockImplementation(() => startup.promise);
      await view.beginToListening(source);

      const teardown = deferred<void>();
      view.stopLocalConfirmation.mockImplementation(() => teardown.promise);
      act(() => { view.value.confirmation?.actions.retry(); });
      await settleReact();
      teardown.resolve();
      await settleReact();
      expect(view.retryCommand).toHaveBeenCalledOnce();

      const localStops = view.stopLocalConfirmation.mock.calls.length;
      startup.resolve(true);
      await settleReact();

      expect(view.stopLocalConfirmation).toHaveBeenCalledTimes(localStops);
      expect(view.retryCommand).toHaveBeenCalledOnce();
    },
  );

  it('expires the listening window without submitting, then dismisses safely', async () => {
    const view = await confirmationHarness();
    await view.beginToListening();
    await clock.advance(15000);
    await settleReact();
    expect(view.value.confirmation?.phase).toBe('expired');
    expect(view.submitCommand).not.toHaveBeenCalled();
    await clock.advance(60000);
    await settleReact();
    expect(view.value.confirmation).toBeUndefined();
    expect(view.rearmConversation).toHaveBeenCalledOnce();
    expect(view.submitCommand).not.toHaveBeenCalled();
  });

  it('keeps confirmation off when explicitly disabled', async () => {
    const view = await confirmationHarness({ confirmVoiceCommands: false });
    expect(view.begin('Run tests', 'system')).toBe(false);
    expect(view.value.confirmation).toBeUndefined();
    expect(view.submitCommand).not.toHaveBeenCalled();
  });

  it('cannot submit the same confirmation twice', async () => {
    const view = await confirmationHarness();
    await view.beginToListening();
    act(() => { view.value.handleResult('yes', true); });
    act(() => { view.value.handleResult('yes', true); });
    await settleReact();
    expect(view.submitCommand).toHaveBeenCalledOnce();
  });
});
