import type { ExpoSpeechRecognitionResult, SetCategoryOptions } from 'expo-speech-recognition';
import { getLocales } from 'expo-localization';

export const IOS_RECOGNITION_CATEGORY: SetCategoryOptions = {
  category: 'playAndRecord',
  categoryOptions: ['defaultToSpeaker', 'allowBluetooth'],
  mode: 'measurement',
};

/** Avoid Android 12 and earlier's ten-minute minimum for continuous conversation. */
export function resolveContinuousRecognition(
  platform: string,
  version: number | string,
  source: string,
  requested: boolean,
) {
  return platform === 'android' && Number(version) < 33 && source === 'conversation'
    ? false
    : requested;
}

/** Android before 33 lacks segmented continuous sessions: pauses restart partials without a final. */
export function needsSpeechPauseCheckpoint(platform: string, version: number | string) {
  return platform === 'android' && Number(version) < 33;
}

/**
 * Resolve the recognizer locale. The empty preference means "follow the
 * system", matching the settings copy and the system-playback behavior.
 */
export function resolveSpeechInputLocale(locale?: string) {
  if (locale) {
    return locale;
  }
  try {
    return getLocales()[0]?.languageTag || 'en-US';
  } catch {
    return 'en-US';
  }
}

/** Non-empty transcripts in recognizer order; the first is the top hypothesis. */
export function resultTranscripts(results: readonly ExpoSpeechRecognitionResult[]) {
  return results.map((result) => result.transcript?.trim() ?? '').filter(Boolean);
}
