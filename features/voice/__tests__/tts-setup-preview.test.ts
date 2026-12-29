// @vitest-environment happy-dom

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useTtsSetup } from '@/features/voice/ui/use-tts-setup';
import { defaultChatPreferences } from '@/shared/preferences/opencode-preferences';
import { renderHook } from '../../../tests/helpers/render-hook';

const mocks = vi.hoisted(() => ({
  removeLegacyLocalTtsModels: vi.fn(async () => {}),
  speakText: vi.fn(async () => true),
  stopSpeaking: vi.fn(async () => {}),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('expo-file-system', () => ({ File: class {}, Paths: {} }));
vi.mock('@/shared/platform/voice/speech-output', () => ({
  speakText: mocks.speakText,
  stopSpeaking: mocks.stopSpeaking,
}));
vi.mock('@/shared/platform/voice/tts/runtime', () => ({
  releaseLocalTtsRuntime: vi.fn(async () => {}),
}));
vi.mock('@/shared/platform/voice/tts/models', () => ({
  cleanupLocalTtsStaging: vi.fn(async () => {}),
  getLegacyLocalTtsStorageBytes: () => 321,
  getLocalTtsModelStatus: () => 'ready',
  getLocalTtsModelStatuses: () => ({ 'pocket-en-2026-01-26': 'ready' }),
  getLocalTtsStorageBytes: () => 321,
  installLocalTtsModel: vi.fn(async () => {}),
  removeLegacyLocalTtsModels: mocks.removeLegacyLocalTtsModels,
  removeLocalTtsModel: vi.fn(async () => {}),
}));

describe('local voice preview', () => {
  it('uses sample text in the voice model language rather than the interface language', async () => {
    const view = renderHook(
      () => useTtsSetup({
        chatPreferences: defaultChatPreferences,
        rate: 1,
        updateChatPreferences: vi.fn(),
      }),
      {},
    );

    await act(async () => {
      await view.result.current.preview('pocket-en-javert');
    });

    expect(mocks.speakText).toHaveBeenCalledWith(expect.objectContaining({
      language: 'en-US',
      playback: { engine: 'local', voiceId: 'pocket-en-javert' },
      text: 'Voice playback is working.',
    }));
  });

  it('removes retained legacy files only when the cleanup action is invoked', async () => {
    const view = renderHook(
      () => useTtsSetup({
        chatPreferences: defaultChatPreferences,
        rate: 1,
        updateChatPreferences: vi.fn(),
      }),
      {},
    );

    expect(view.result.current.legacyStorageBytes).toBe(321);
    expect(mocks.removeLegacyLocalTtsModels).not.toHaveBeenCalled();

    await act(async () => {
      await view.result.current.removeLegacy();
    });

    expect(mocks.removeLegacyLocalTtsModels).toHaveBeenCalledOnce();
  });
});
