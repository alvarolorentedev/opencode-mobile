// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import type { PendingConfirmation } from '@/features/voice/state/conversation/confirmation-types';
import { renderHook } from '../../../tests/helpers/render-hook';

vi.mock('@/shared/platform/voice/speech-output', () => ({ stopSpeaking: vi.fn(async () => undefined) }));

const { useConfirmationInteractionPause } = await import('@/features/voice/state/conversation/use-confirmation-interaction-pause');

const record: PendingConfirmation = { id: 1, text: 'Deploy the fix', source: 'system', phase: 'listening' };

describe('confirmation interaction pause', () => {
  it('suspends the prompt and resumes the same command after the request settles', () => {
    const state = { current: record };
    const options = {
      claimCapture: vi.fn(),
      clearTimers: vi.fn(),
      readPending: () => state.current,
      setSpeaking: vi.fn(),
      speakPrompt: vi.fn(async () => undefined),
      startListening: vi.fn(async () => undefined),
      stopCapture: vi.fn(async () => undefined),
      update: (patch: Partial<PendingConfirmation>) => { state.current = { ...state.current, ...patch }; },
    };
    const props = (interactionPending: boolean) => ({ interactionPending, ...options });
    const view = renderHook(useConfirmationInteractionPause, props(true));

    expect(options.clearTimers).toHaveBeenCalledOnce();
    expect(options.setSpeaking).toHaveBeenCalledWith(false);
    expect(options.stopCapture).toHaveBeenCalledOnce();
    expect(state.current.phase).toBe('prompting');

    view.rerender(props(false));
    expect(options.speakPrompt).toHaveBeenCalledWith(state.current);
    expect(options.startListening).not.toHaveBeenCalled();
  });
});
