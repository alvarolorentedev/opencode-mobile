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
import { LocalTtsUnavailableError } from '@/shared/platform/voice/tts/types';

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
    await expect(speakText({ text: 'Agent request', playback: { engine: 'local', voiceId: 'pack' }, fallbackToSystem: false })).resolves.toBe(false);
    expect(mocks.speakSystem).not.toHaveBeenCalled();
  });

  it('reports an unavailable legacy voice and reads the reply with system speech', async () => {
    mocks.localSpeak.mockRejectedValueOnce(new LocalTtsUnavailableError('missing'));
    mocks.speakSystem.mockImplementationOnce(({ onStart, onDone }: { onStart: () => void; onDone: () => void }) => {
      onStart();
      onDone();
      return Promise.resolve(true);
    });
    const fallback = vi.fn();

    await expect(speakText({
      text: 'Agent request',
      onEngineFallback: fallback,
      playback: { engine: 'local', voiceId: 'piper-es' },
    })).resolves.toBe(true);

    expect(fallback).toHaveBeenCalledWith('missing');
    expect(mocks.speakSystem).toHaveBeenCalledOnce();
  });
});

describe('speakText interrupt races', () => {
  beforeEach(async () => {
    await stopSpeaking();
    vi.clearAllMocks();
    mocks.speakSystem.mockReset();
    mocks.localSpeak.mockReset();
    mocks.initialize.mockReset();
    mocks.activate.mockReset();
    mocks.deactivate.mockReset();
    mocks.stopSystem.mockReset();
    mocks.stopLocal.mockReset();
    mocks.initialize.mockResolvedValue(undefined);
    mocks.activate.mockResolvedValue(undefined);
    mocks.deactivate.mockResolvedValue(undefined);
    mocks.stopSystem.mockResolvedValue(undefined);
    mocks.stopLocal.mockResolvedValue(undefined);
    mocks.speakSystem.mockResolvedValue(true);
  });
  afterEach(async () => { await stopSpeaking(); });

  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => { resolve = res; });
    return { promise, resolve };
  }

  it('does not speak when stopped during audio initialization', async () => {
    const init = deferred();
    mocks.initialize.mockImplementationOnce(() => init.promise);
    const promise = speakText({ text: 'Hello' });
    await vi.waitFor(() => expect(mocks.initialize).toHaveBeenCalled());
    void stopSpeaking();
    init.resolve();
    await expect(promise).resolves.toBe(true);
    expect(mocks.speakSystem).not.toHaveBeenCalled();
  });

  it('does not speak when stopped during ducking deactivation', async () => {
    const deact = deferred();
    mocks.deactivate.mockImplementationOnce(() => deact.promise);
    const promise = speakText({ text: 'Hello' });
    await vi.waitFor(() => expect(mocks.deactivate).toHaveBeenCalled());
    void stopSpeaking();
    deact.resolve();
    await expect(promise).resolves.toBe(true);
    expect(mocks.speakSystem).not.toHaveBeenCalled();
  });

  it('does not speak when stopped during ducking activation', async () => {
    const duck = deferred();
    mocks.activate.mockImplementationOnce(() => duck.promise);
    const promise = speakText({ text: 'Hello' });
    await vi.waitFor(() => expect(mocks.activate).toHaveBeenCalled());
    void stopSpeaking();
    duck.resolve();
    await expect(promise).resolves.toBe(true);
    expect(mocks.speakSystem).not.toHaveBeenCalled();
  });

  it('only one of two overlapping interrupting starts speaks', async () => {
    const p1 = speakText({ text: 'First' });
    const p2 = speakText({ text: 'Second' });
    await Promise.all([p1, p2]);
    expect(mocks.speakSystem).toHaveBeenCalledOnce();
  });

  it('does not let a stale interrupting request tear down a newer run', async () => {
    const cancelDeferred = deferred();
    mocks.stopLocal.mockImplementationOnce(() => cancelDeferred.promise);

    let resolveLocal: (() => void) | undefined;
    mocks.localSpeak.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise<boolean>((resolve) => {
      const finish = () => resolve(true);
      if (signal.aborted) finish();
      else signal.addEventListener('abort', finish, { once: true });
    }));

    const first = speakText({ text: 'First', interrupt: false, playback: { engine: 'local', voiceId: 'pack' } });
    await vi.waitFor(() => expect(mocks.localSpeak).toHaveBeenCalled());

    const older = speakText({ text: 'Older' });
    await vi.waitFor(() => expect(mocks.stopLocal).toHaveBeenCalled());

    const newer = speakText({ text: 'Newer' });

    cancelDeferred.resolve();
    await Promise.all([first, older, newer]);

    expect(mocks.stopSystem).toHaveBeenCalledTimes(1);
    expect(mocks.speakSystem).toHaveBeenCalledOnce();

    await stopSpeaking();
  });
});
