import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

const DRAIN_TIMEOUT_MS = 3000;
const STATE_TIMEOUT_MS = 1000;
const STOP_FALLBACK_MS = 1500;

export type RecognitionSession = {
  ended: Promise<true>;
  finish: () => void;
  stopFallback?: ReturnType<typeof setTimeout>;
};

export function clearStopFallback(session: RecognitionSession | undefined) {
  if (!session?.stopFallback) return;
  clearTimeout(session.stopFallback);
  session.stopFallback = undefined;
}

/** A recognizer that ignores stopListening must not wedge the next session. */
export function armStopFallback(session: RecognitionSession, isStopping: () => boolean) {
  clearStopFallback(session);
  session.stopFallback = setTimeout(() => {
    session.stopFallback = undefined;
    if (!isStopping()) return;
    try { ExpoSpeechRecognitionModule.abort(); } catch { /* transient native state */ }
  }, STOP_FALLBACK_MS);
}

async function withTimeout<T>(pending: Promise<T>, ms: number): Promise<T | undefined> {
  let resolveTimeout!: (value: undefined) => void;
  const timeout = new Promise<undefined>((resolve) => { resolveTimeout = resolve; });
  const timer = setTimeout(() => resolveTimeout(undefined), ms);
  try {
    return await Promise.race([pending, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function drainRecognition(session: { ended: Promise<true>; finish: () => void }, waitForEnd: boolean) {
  if (waitForEnd && await withTimeout(session.ended, DRAIN_TIMEOUT_MS)) return true;
  try {
    const state = await withTimeout(Promise.race([session.ended, ExpoSpeechRecognitionModule.getStateAsync()]), STATE_TIMEOUT_MS);
    if (state === true) return true;
    if (state === 'inactive') {
      session.finish();
      return true;
    }
  } catch {
    // Retain ownership when native state cannot be confirmed.
  }
  return false;
}
