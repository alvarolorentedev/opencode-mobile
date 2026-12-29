import type { SpeechPlayback } from '@/shared/platform/voice/speech-types';

export type SpeechPlaybackPreferences = {
  ttsEngine?: 'system' | 'local';
  localTtsVoiceId?: string;
  // Legacy selection retained for users upgrading from the Piper/Kokoro catalog.
  localTtsPackId?: string;
  speechVoiceId?: string;
};

/**
 * Resolve playback without touching native state. A legacy local selection is
 * still sent to the local path so that it reports an explicit fallback instead
 * of claiming that local playback is active.
 */
export function getSpeechPlayback(preferences: SpeechPlaybackPreferences): SpeechPlayback {
  const localVoiceId = preferences.localTtsVoiceId ?? preferences.localTtsPackId;
  if (preferences.ttsEngine === 'local' && localVoiceId) {
    return { engine: 'local', voiceId: localVoiceId };
  }
  return { engine: 'system', voice: preferences.speechVoiceId };
}
