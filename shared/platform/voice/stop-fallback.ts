import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

const STOP_FALLBACK_MS = 1500;
let stopFallbackTimer: ReturnType<typeof setTimeout> | undefined;

export function clearStopFallback() {
  if (stopFallbackTimer) {
    clearTimeout(stopFallbackTimer);
    stopFallbackTimer = undefined;
  }
}

/** A recognizer that ignores stopListening must not wedge the next session. */
export function armStopFallback(isStopping: () => boolean) {
  clearStopFallback();
  stopFallbackTimer = setTimeout(() => {
    stopFallbackTimer = undefined;
    if (!isStopping()) return;
    try { ExpoSpeechRecognitionModule.abort(); } catch { /* transient native state */ }
  }, STOP_FALLBACK_MS);
}
