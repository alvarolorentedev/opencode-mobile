import { loadSherpaRuntime } from '@/shared/platform/voice/local-wake-word/sherpa';
import { getLocalTtsVoice } from '@/shared/platform/voice/tts/catalog';
import {
  getLocalTtsModelPaths,
  getLocalTtsModelStatus,
  getLocalTtsVoiceReferenceFile,
} from '@/shared/platform/voice/tts/models';
import { deleteLocalTtsFile } from '@/shared/platform/voice/tts/player';
import {
  LocalTtsUnavailableError,
  type LocalTtsModelId,
  type LocalTtsVoiceId,
} from '@/shared/platform/voice/tts/types';
import type { SherpaRuntime } from '@/shared/platform/voice/local-wake-word/types';

const IDLE_RELEASE_MS = 180_000;
const INITIALIZE_TIMEOUT_MS = 20_000;
const GENERATION_TIMEOUT_MS = 60_000;

type TtsRuntime = NonNullable<SherpaRuntime['TTS']>;

type LoadedTts = {
  modelId: LocalTtsModelId;
  tts: TtsRuntime;
  sampleRate: number;
};

type Initialization = {
  modelId: LocalTtsModelId;
  deadline: number;
  promise: Promise<LoadedTts>;
};

type ActiveGeneration = {
  id: number;
  runId?: number;
  tts: TtsRuntime;
  nativePromise: Promise<void>;
  rejectCaller: (error: Error) => void;
  stale: boolean;
};

let loaded: LoadedTts | undefined;
let initialization: Initialization | undefined;
let activeGeneration: ActiveGeneration | undefined;
let releasePromise: Promise<void> | undefined;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
let runtimeGeneration = 0;
let generationSequence = 0;

const sessionId = Math.random().toString(36).slice(2, 10);

function nativeTts() {
  const tts = loadSherpaRuntime()?.TTS;
  if (!tts) {
    throw new LocalTtsUnavailableError('unsupported');
  }
  return tts;
}

function clearReleaseTimer() {
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
  }
}

function scheduleRelease() {
  clearReleaseTimer();
  releaseTimer = setTimeout(() => {
    releaseTimer = undefined;
    void releaseLocalTtsRuntime().catch(() => undefined);
  }, IDLE_RELEASE_MS);
}

function bestEffortStop(tts: TtsRuntime) {
  // On iOS this does not interrupt native inference. Do not await it or treat
  // its result as proof that the outstanding generation has finished.
  void tts.stopSpeech().catch(() => undefined);
}

function waitForInitialization<T>(
  promise: Promise<T>,
  deadline: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: Error, value?: T) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      signal?.removeEventListener('abort', abort);
      if (error) {
        reject(error);
      } else {
        resolve(value as T);
      }
    };
    const abort = () => finish(new LocalTtsUnavailableError('not-ready', 'On-device speech was cancelled while loading.'));
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      finish(new LocalTtsUnavailableError('not-ready', 'The on-device voice took too long to initialize.'));
      return;
    }
    timer = setTimeout(
      () => finish(new LocalTtsUnavailableError('not-ready', 'The on-device voice took too long to initialize.')),
      remaining,
    );
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => finish(undefined, value),
      (error: unknown) => finish(error instanceof Error ? error : new Error('Could not load the on-device voice.')),
    );
  });
}

async function initializeModel(modelId: LocalTtsModelId, generation: number): Promise<LoadedTts> {
  const paths = getLocalTtsModelPaths(modelId);
  if (!paths) {
    throw new LocalTtsUnavailableError('missing');
  }
  const tts = nativeTts();
  if (loaded && loaded.modelId !== modelId) {
    const previous = loaded;
    loaded = undefined;
    await previous.tts.release().catch(() => undefined);
  }

  try {
    const result = await tts.initialize({
      ttsModelType: 'pocket',
      modelDir: paths.modelDir,
      lmFlowFile: paths.files.lmFlow,
      lmMainFile: paths.files.lmMain,
      encoderFile: paths.files.encoder,
      decoderFile: paths.files.decoder,
      textConditionerFile: paths.files.textConditioner,
      vocabFile: paths.files.vocab,
      tokenScoresFile: paths.files.tokenScores,
      numThreads: 2,
    });
    if (!result.success) {
      throw new LocalTtsUnavailableError('init-failed', result.error || 'Could not load the on-device voice.');
    }
    if (generation !== runtimeGeneration) {
      await tts.release().catch(() => undefined);
      throw new LocalTtsUnavailableError('init-failed', 'The on-device voice was released while loading.');
    }
    const next = { modelId, tts, sampleRate: result.sampleRate };
    loaded = next;
    return next;
  } catch (error) {
    if (error instanceof LocalTtsUnavailableError) {
      throw error;
    }
    throw new LocalTtsUnavailableError(
      'init-failed',
      error instanceof Error ? error.message : 'Could not load the on-device voice.',
    );
  }
}

export async function ensureLocalTtsRuntime(
  voiceId: LocalTtsVoiceId,
  signal?: AbortSignal,
): Promise<LoadedTts> {
  const voice = getLocalTtsVoice(voiceId);
  if (!voice) {
    throw new LocalTtsUnavailableError('missing');
  }
  if (activeGeneration) {
    throw new LocalTtsUnavailableError('not-ready', 'The previous on-device generation is still finishing.');
  }
  if (releasePromise) {
    throw new LocalTtsUnavailableError('not-ready', 'The on-device voice is being released.');
  }
  clearReleaseTimer();

  if (loaded?.modelId === voice.modelId) {
    return loaded;
  }

  if (getLocalTtsModelStatus(voice.modelId) !== 'ready') {
    throw new LocalTtsUnavailableError('missing');
  }

  if (initialization?.modelId === voice.modelId) {
    return waitForInitialization(initialization.promise, initialization.deadline, signal);
  }
  if (initialization) {
    await waitForInitialization(initialization.promise, initialization.deadline, signal);
    return ensureLocalTtsRuntime(voiceId, signal);
  }

  const generation = runtimeGeneration;
  const record = {
    modelId: voice.modelId,
    deadline: Date.now() + INITIALIZE_TIMEOUT_MS,
  } as Initialization;
  record.promise = initializeModel(voice.modelId, generation).finally(() => {
    if (initialization === record) {
      initialization = undefined;
    }
  });
  initialization = record;
  return waitForInitialization(record.promise, record.deadline, signal);
}

function nextFileNamePrefix(voiceId: LocalTtsVoiceId) {
  generationSequence += 1;
  // iOS appends a second-resolution timestamp. The per-session nonce and
  // sequence keep requests distinct even when two finish in the same second.
  return `opencode-tts-${voiceId}-${sessionId}-${generationSequence}`;
}

function ownsGenerationFile(filePath: string, prefix: string) {
  const name = filePath.replace(/\\/g, '/').split('/').pop() ?? '';
  return name.startsWith(`${prefix}_`) && name.endsWith('.wav');
}

export async function generateLocalTtsChunk(
  voiceId: LocalTtsVoiceId,
  text: string,
  options: { signal?: AbortSignal; runId?: number } = {},
): Promise<string> {
  const { signal, runId } = options;
  if (signal?.aborted) {
    throw new LocalTtsUnavailableError('not-ready', 'On-device speech was cancelled.');
  }
  if (activeGeneration) {
    throw new LocalTtsUnavailableError('not-ready', 'The previous on-device generation is still finishing.');
  }

  const runtime = await ensureLocalTtsRuntime(voiceId, signal);
  if (signal?.aborted) {
    throw new LocalTtsUnavailableError('not-ready', 'On-device speech was cancelled.');
  }
  if (activeGeneration) {
    throw new LocalTtsUnavailableError('not-ready', 'The previous on-device generation is still finishing.');
  }

  const referenceAudioFile = getLocalTtsVoiceReferenceFile(voiceId);
  if (!referenceAudioFile) {
    throw new LocalTtsUnavailableError('missing');
  }

  const prefix = nextFileNamePrefix(voiceId);
  let resolveCaller!: (filePath: string) => void;
  let rejectCaller!: (error: Error) => void;
  const caller = new Promise<string>((resolve, reject) => {
    resolveCaller = resolve;
    rejectCaller = reject;
  });
  let callerSettled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finishCaller = (error?: Error, filePath?: string) => {
    if (callerSettled) {
      return;
    }
    callerSettled = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    if (error) {
      rejectCaller(error);
    } else {
      resolveCaller(filePath!);
    }
  };

  const record = {
    id: generationSequence,
    runId,
    tts: runtime.tts,
    nativePromise: Promise.resolve(),
    rejectCaller: (error: Error) => finishCaller(error),
    stale: false,
  } as ActiveGeneration;

  const invalidate = (message: string) => {
    if (record.stale) {
      return;
    }
    record.stale = true;
    bestEffortStop(runtime.tts);
    finishCaller(new LocalTtsUnavailableError('not-ready', message));
  };
  function onAbort() {
    invalidate('On-device speech was cancelled.');
  }
  signal?.addEventListener('abort', onAbort, { once: true });

  const nativePromise = runtime.tts.generateSpeech(text, {
    playAudio: false,
    fileNamePrefix: prefix,
    referenceAudioFile,
  });
  activeGeneration = record;

  record.nativePromise = nativePromise.then(
    (result) => {
      if (activeGeneration === record) {
        activeGeneration = undefined;
      }
      const filePath = result.filePath;
      const usable = result.success && filePath && ownsGenerationFile(filePath, prefix);
      if (!result.success || !filePath) {
        finishCaller(new LocalTtsUnavailableError(
          'init-failed',
          result.error || 'The on-device voice could not synthesize this reply.',
        ));
      } else if (!usable) {
        finishCaller(new LocalTtsUnavailableError('init-failed', 'The on-device voice returned an unexpected audio file.'));
      } else if (record.stale) {
        deleteLocalTtsFile(filePath!);
        finishCaller(new LocalTtsUnavailableError('not-ready', 'The on-device result was no longer needed.'));
      } else {
        finishCaller(undefined, filePath!);
      }
    },
    (error: unknown) => {
      if (activeGeneration === record) {
        activeGeneration = undefined;
      }
      finishCaller(new LocalTtsUnavailableError(
        'init-failed',
        error instanceof Error ? error.message : 'The on-device voice could not synthesize this reply.',
      ));
    },
  ).finally(() => {
    if (activeGeneration === record) {
      activeGeneration = undefined;
    }
    if (!releasePromise) {
      scheduleRelease();
    }
  });

  timer = setTimeout(() => {
    invalidate('The on-device voice took too long to produce audio.');
  }, GENERATION_TIMEOUT_MS);

  try {
    return await caller;
  } catch (error) {
    // The caller can continue with system speech while native inference drains.
    throw error;
  }
}

export function stopLocalTtsGeneration(runId?: number) {
  const active = activeGeneration;
  if (!active || (runId !== undefined && active.runId !== undefined && active.runId !== runId)) {
    return;
  }
  active.stale = true;
  bestEffortStop(active.tts);
  active.rejectCaller(new LocalTtsUnavailableError('not-ready', 'On-device speech was cancelled.'));
}

export async function releaseLocalTtsRuntime() {
  if (releasePromise) {
    return releasePromise;
  }
  clearReleaseTimer();
  runtimeGeneration += 1;
  const current = loaded;
  const pendingInit = initialization;
  const active = activeGeneration;
  loaded = undefined;
  if (active) {
    active.stale = true;
    bestEffortStop(active.tts);
    active.rejectCaller(new LocalTtsUnavailableError('not-ready', 'On-device speech was released.'));
  }

  const release = (async () => {
    // Release is only safe after an outstanding native generation settles.
    if (active) {
      await active.nativePromise.catch(() => undefined);
    }
    if (pendingInit) {
      await pendingInit.promise.catch(() => undefined);
    }
    if (current) {
      await current.tts.release().catch(() => undefined);
    }
  })().finally(() => {
    if (releasePromise === release) {
      releasePromise = undefined;
    }
  });
  releasePromise = release;
  return release;
}

export function prewarmLocalTts(voiceId: string) {
  const voice = getLocalTtsVoice(voiceId);
  if (!voice || activeGeneration || getLocalTtsModelStatus(voice.modelId) !== 'ready') {
    return;
  }
  void ensureLocalTtsRuntime(voice.id)
    .finally(() => scheduleRelease())
    .catch(() => undefined);
}

export function scheduleLocalTtsRelease() {
  scheduleRelease();
}
