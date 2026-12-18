import { useCallback, useLayoutEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useSpeechRecognitionEvent } from 'expo-speech-recognition';

import { needsSpeechPauseCheckpoint } from '@/shared/platform/voice/speech-input-config';

// Android before 33 restarts partials after a pause in the same continuous
// session without a final result. Commit the finished utterance before resumed
// speech appends; the initial start and repeated starts without speechend are
// not boundaries.
export function useSpeechStartBoundary(
  active: () => boolean,
  onBoundary?: () => void,
  onSpeechStart?: () => void,
) {
  const onBoundaryRef = useRef(onBoundary);
  const onSpeechStartRef = useRef(onSpeechStart);
  useLayoutEffect(() => {
    onBoundaryRef.current = onBoundary;
    onSpeechStartRef.current = onSpeechStart;
  }, [onBoundary, onSpeechStart]);
  const speechEndedRef = useRef(false);
  useSpeechRecognitionEvent('speechstart', () => {
    if (!active()) return;
    const resumed = speechEndedRef.current;
    speechEndedRef.current = false;
    if (resumed && needsSpeechPauseCheckpoint(Platform.OS, Platform.Version)) onBoundaryRef.current?.();
    onSpeechStartRef.current?.();
  });
  useSpeechRecognitionEvent('speechend', () => {
    if (active()) speechEndedRef.current = true;
  });
  return useCallback(() => { speechEndedRef.current = false; }, []);
}
