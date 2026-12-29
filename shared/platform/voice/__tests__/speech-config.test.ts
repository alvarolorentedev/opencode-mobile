import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { getSpeechPlayback } from '@/shared/platform/voice/speech-config';

describe('speech playback selection', () => {
  it('uses the system engine unless a local voice is explicitly selected', () => {
    assert.deepEqual(
      JSON.parse(JSON.stringify(getSpeechPlayback({ speechVoiceId: 'voice-1' }))),
      { engine: 'system', voice: 'voice-1' },
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(getSpeechPlayback({ ttsEngine: 'local', localTtsVoiceId: 'pocket-en-javert' }))),
      { engine: 'local', voiceId: 'pocket-en-javert' },
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(getSpeechPlayback({ ttsEngine: 'local' }))),
      { engine: 'system' },
    );
  });

  it('keeps a legacy local selection on the local path so it reports system fallback', () => {
    assert.deepEqual(
      JSON.parse(JSON.stringify(getSpeechPlayback({ ttsEngine: 'local', localTtsPackId: 'piper-es' }))),
      { engine: 'local', voiceId: 'piper-es' },
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(getSpeechPlayback({
        ttsEngine: 'local',
        localTtsPackId: 'piper-es',
        localTtsVoiceId: 'pocket-en-javert',
      }))),
      { engine: 'local', voiceId: 'pocket-en-javert' },
    );
  });
});
