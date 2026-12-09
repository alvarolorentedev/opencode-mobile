import { useEffect, useRef } from 'react';

import { stopSpeaking } from '@/shared/platform/voice/speech-output';
import type { PendingConfirmation } from '@/features/voice/state/conversation/confirmation-types';

// A permission or question owns the screen while it is answered. Suspend the
// confirmation prompt, capture and timers, then resume the same prompt.
export function useConfirmationInteractionPause({
  claimCapture, interactionPending, clearTimers, readPending, setSpeaking, speakPrompt, startListening, stopCapture, update,
}: {
  claimCapture: () => number;
  interactionPending: boolean;
  clearTimers: () => void;
  readPending: () => PendingConfirmation | undefined;
  setSpeaking: (value: boolean) => void;
  speakPrompt: (record: PendingConfirmation) => Promise<void>;
  startListening: (id: number) => Promise<void>;
  stopCapture: () => Promise<void>;
  update: (patch: Partial<PendingConfirmation>) => void;
}) {
  const pausedRef = useRef(false);

  useEffect(() => {
    if (!interactionPending) {
      return;
    }
    pausedRef.current = true;
    claimCapture();
    clearTimers();
    setSpeaking(false);
    const current = readPending();
    if (current?.phase === 'listening') {
      update({ phase: 'prompting' });
    }
    void stopCapture();
    void stopSpeaking().catch(() => undefined);
  }, [claimCapture, clearTimers, interactionPending, readPending, setSpeaking, stopCapture, update]);

  useEffect(() => {
    if (interactionPending || !pausedRef.current) {
      return;
    }
    pausedRef.current = false;
    const current = readPending();
    if (current?.phase === 'prompting') {
      void speakPrompt(current);
    } else if (current?.phase === 'listening') {
      void startListening(current.id);
    }
  }, [interactionPending, readPending, speakPrompt, startListening]);
}
