import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import { needsSpeechPauseCheckpoint, resolveContinuousRecognition, resolveSpeechInputLocale, resultTranscripts } from '@/shared/platform/voice/speech-input-config';

const { getLocales } = vi.hoisted(() => ({ getLocales: vi.fn() }));
vi.mock('expo-localization', () => ({ getLocales }));

it('uses single-utterance recognition for Android 12 and older conversation only', () => {
  assert.equal(resolveContinuousRecognition('android', 32, 'conversation', true), false);
  assert.equal(resolveContinuousRecognition('android', 31, 'conversation', true), false);
  assert.equal(resolveContinuousRecognition('android', 33, 'conversation', true), true);
  assert.equal(resolveContinuousRecognition('android', 31, 'dictation', true), true);
  assert.equal(resolveContinuousRecognition('ios', '17.0', 'conversation', true), true);
  assert.equal(resolveContinuousRecognition('android', 33, 'conversation', false), false);
});

it('checkpoints resumed speech pauses on Android before segmented sessions', () => {
  assert.equal(needsSpeechPauseCheckpoint('android', 30), true);
  assert.equal(needsSpeechPauseCheckpoint('android', 32), true);
  assert.equal(needsSpeechPauseCheckpoint('android', 33), false);
  assert.equal(needsSpeechPauseCheckpoint('ios', '17.0'), false);
});

it('follows the system locale when the setting is empty and keeps an explicit override', async () => {
  getLocales.mockReturnValue([{ languageTag: 'de-DE' }]);
  assert.equal(resolveSpeechInputLocale(), 'de-DE');
  assert.equal(resolveSpeechInputLocale('fr-FR'), 'fr-FR');
});

it('falls back to en-US when the device locale cannot be read', async () => {
  getLocales.mockImplementation(() => { throw new Error('unavailable'); });
  assert.equal(resolveSpeechInputLocale(), 'en-US');
});

it('keeps non-empty transcripts in recognizer order', async () => {
  assert.deepEqual(
    resultTranscripts([
      { transcript: ' hey code ', confidence: 0.5, segments: [] },
      { transcript: '', confidence: 0, segments: [] },
      { transcript: 'a code', confidence: 0.2, segments: [] },
    ]),
    ['hey code', 'a code'],
  );
});
