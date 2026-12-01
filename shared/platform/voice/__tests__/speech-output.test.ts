import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activate: vi.fn(async () => {}),
  deactivate: vi.fn(async () => {}),
  initialize: vi.fn(async () => {}),
  localSpeak: vi.fn(),
  speakSystem: vi.fn(),
  stopLocal: vi.fn(async () => {}),
  stopSystem: vi.fn(async () => {}),
}));

vi.mock('@/shared/platform/voice/audio-session', () => ({
  activateVoiceDuckingAsync: mocks.activate,
  deactivateVoiceDuckingAsync: mocks.deactivate,
  initializeVoiceAudioAsync: mocks.initialize,
}));
vi.mock('@/shared/platform/voice/speech-text', () => ({ prepareSpeechText: (text: string) => ({ chunks: [text] }) }));
vi.mock('@/shared/platform/voice/system-tts', () => ({
  getSpeechVoiceOptions: vi.fn(),
  speakSystemText: mocks.speakSystem,
  stopSystemSpeech: mocks.stopSystem,
}));
vi.mock('@/shared/platform/voice/tts/engine', () => ({ speakLocalText: mocks.localSpeak }));
vi.mock('@/shared/platform/voice/tts/runtime', () => ({ stopLocalTtsGeneration: mocks.stopLocal }));

// eslint-disable-next-line import/first -- Vitest hoists the module mocks above this import.
import { speakText, stopSpeaking } from '@/shared/platform/voice/speech-output';

describe('speakText agent controls', () => {
  beforeEach(async () => {
    await stopSpeaking();
    vi.clearAllMocks();
    mocks.speakSystem.mockReset();
    mocks.localSpeak.mockReset();
  });
  afterEach(async () => { await stopSpeaking(); });

  it('does not interrupt speech already in progress when interrupt is false', async () => {
    let complete: (() => void) | undefined;
    mocks.speakSystem.mockImplementation(({ onStart, onDone }: { onStart: () => void; onDone: () => void }) => {
      onStart();
      return new Promise<boolean>((resolve) => {
        complete = () => { onDone(); resolve(true); };
      });
    });

    const existing = speakText({ text: 'Existing reply' });
    await vi.waitFor(() => expect(mocks.speakSystem).toHaveBeenCalledOnce());
    await expect(speakText({ text: 'Agent request', interrupt: false })).resolves.toBe(false);
    expect(mocks.stopSystem).toHaveBeenCalledTimes(1);
    complete?.();
    await expect(existing).resolves.toBe(true);
  });

  it('does not fall back to system speech when disabled for the request', async () => {
    mocks.localSpeak.mockRejectedValue(new Error('Local engine unavailable'));
    await expect(speakText({ text: 'Agent request', playback: { engine: 'local', packId: 'pack', speakerId: 0 }, fallbackToSystem: false })).resolves.toBe(false);
    expect(mocks.speakSystem).not.toHaveBeenCalled();
  });
});
