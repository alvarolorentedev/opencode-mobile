import { activateVoiceDuckingAsync, deactivateVoiceDuckingAsync, initializeVoiceAudioAsync } from '@/shared/platform/voice/audio-session';
import { prepareSpeechText } from '@/shared/platform/voice/speech-text';
import type { SpeakTextOptions } from '@/shared/platform/voice/speech-types';
import { LocalTtsUnavailableError } from '@/shared/platform/voice/tts/types';
import { getSpeechVoiceOptions, speakSystemText, stopSystemSpeech } from '@/shared/platform/voice/system-tts';

export type { SpeakTextOptions,   SpeechVoiceOption } from '@/shared/platform/voice/speech-types';
export { getSpeechVoiceOptions, initializeVoiceAudioAsync };

type ActiveRun = {
  id: number;
  controller: AbortController;
  cancel?: () => Promise<void>;
};

let runSequence = 0;
const activeRuns = new Map<number, ActiveRun>();

function stopCancel(cancel?: () => Promise<void>) {
  return cancel?.().catch(() => undefined);
}

/**
 * Speak one assistant reply. Both engines share this facade so manual play,
 * auto-play, conversation readback, and the voice check all have the same
 * completion, cancellation, and fallback behavior.
 */
export async function speakText({
  cues,
  language,
  onDone,
  onEngineFallback,
  onError,
  onStart,
  playback = { engine: 'system' },
  rate,
  maxChars,
  interrupt = true,
  fallbackToSystem = true,
  signal,
  text,
}: SpeakTextOptions): Promise<boolean> {
  const prepared = prepareSpeechText(text, {
    cues,
    language,
    maxChars: maxChars ?? (playback.engine === 'local' ? 220 : 450),
  });
  if (prepared.chunks.length === 0 || signal?.aborted) {
    return false;
  }

  if (!interrupt && activeRuns.size > 0) return false;
  const controller = new AbortController();
  // Register before any await so Stop and overlapping starts can invalidate
  // this run by runSequence instead of letting it resurrect after the awaits.
  const runId = ++runSequence;
  const run: ActiveRun = { id: runId, controller };
  activeRuns.set(runId, run);

  if (interrupt) {
    // Stop any earlier playback without invalidating this newly registered run.
    const previousRuns = [...activeRuns.values()].filter((existingRun) => existingRun.id !== runId);
    for (const existingRun of previousRuns) {
      activeRuns.delete(existingRun.id);
    }
    await Promise.all(previousRuns.map(async (existingRun) => {
      existingRun.controller.abort();
      await stopCancel(existingRun.cancel);
    }));
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }
    await stopSystemSpeech();
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }
    await deactivateVoiceDuckingAsync().catch(() => undefined);
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }

    await initializeVoiceAudioAsync().catch(() => undefined);
    if (signal?.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return false;
    }
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }
    await activateVoiceDuckingAsync().catch(() => undefined);
    if (signal?.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return false;
    }
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }
  } else {
    await initializeVoiceAudioAsync().catch(() => undefined);
    if (signal?.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return false;
    }
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }
    await activateVoiceDuckingAsync().catch(() => undefined);
    if (signal?.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return false;
    }
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }
  }
  let settled = false;
  let started = false;

  const finish = (error?: Error) => {
    if (settled || runId !== runSequence) {
      return;
    }
    settled = true;
    signal?.removeEventListener('abort', onExternalAbort);
    if (activeRuns.has(runId)) {
      activeRuns.delete(runId);
    }
    // The next capture must not start while the audio session still belongs to
    // TTS/ducking. Callers use this completion to re-open the microphone.
    void deactivateVoiceDuckingAsync().catch(() => undefined).finally(() => {
      if (runId !== runSequence) {
        return;
      }
      if (error) {
        onError?.(error);
      } else {
        onDone?.();
      }
    });
  };

  const handleStart = () => {
    if (settled || runId !== runSequence || started) {
      return;
    }
    started = true;
    onStart?.();
  };

  const onExternalAbort = () => {
    signal?.removeEventListener('abort', onExternalAbort);
    if (activeRuns.has(runId)) void stopSpeaking();
    else controller.abort();
  };
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  if (playback.engine === 'local') {
    if (runId !== runSequence || controller.signal.aborted) {
      if (activeRuns.get(runId) === run) activeRuns.delete(runId);
      controller.abort();
      return true;
    }
    try {
      const [{ speakLocalText }, { stopLocalTtsGeneration }] = await Promise.all([
        import('@/shared/platform/voice/tts/engine'),
        import('@/shared/platform/voice/tts/runtime'),
      ]);
      if (runId !== runSequence || controller.signal.aborted) {
        if (activeRuns.get(runId) === run) activeRuns.delete(runId);
        controller.abort();
        return true;
      }
      run.cancel = async () => {
        await stopLocalTtsGeneration();
      };

      const localStarted = await speakLocalText({
        chunks: prepared.chunks,
        language,
        onDone: () => finish(),
        onError: (error) => finish(error),
        onStart: handleStart,
        packId: playback.packId,
        rate,
        signal: controller.signal,
        speakerId: playback.speakerId,
      });

      if (runId !== runSequence || controller.signal.aborted) {
        return true;
      }
      return localStarted;
    } catch (error) {
      if (runId !== runSequence || controller.signal.aborted) {
        return true;
      }
      if (error instanceof LocalTtsUnavailableError) {
        try {
          onEngineFallback?.(error.reason);
        } catch {
          // Feedback must never prevent the system fallback.
        }
      } else {
        try {
          onEngineFallback?.('init-failed');
        } catch {
          // Feedback must never prevent the system fallback.
        }
      }
      if (!fallbackToSystem) {
        finish(error instanceof Error ? error : new Error('Local speech playback failed.'));
        return false;
      }
    }
  }

  if (runId !== runSequence || controller.signal.aborted) {
    if (activeRuns.get(runId) === run) activeRuns.delete(runId);
    controller.abort();
    return true;
  }
  try {
    const started = await speakSystemText({
      chunks: prepared.chunks,
      language,
      onDone: () => finish(),
      onError: (error) => finish(error),
      onStart: handleStart,
      rate,
      signal: controller.signal,
      voice: playback.engine === 'system' ? playback.voice : undefined,
    });
    if (controller.signal.aborted) {
      return true;
    }
    return started;
  } catch (error) {
    if (controller.signal.aborted) {
      return true;
    }
    finish(error instanceof Error ? error : new Error('Speech playback failed.'));
    return false;
  } finally {
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function stopSpeaking() {
  const runs = [...activeRuns.values()];
  activeRuns.clear();
  runSequence += 1;
  await Promise.all(runs.map(async (run) => {
    run.controller.abort();
    await stopCancel(run.cancel);
  }));
  await stopSystemSpeech();
  await deactivateVoiceDuckingAsync().catch(() => undefined);
}
