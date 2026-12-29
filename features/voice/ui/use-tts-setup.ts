import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { modelDownloadErrorMessageKey } from '@/shared/platform/models/model-download';
import {
  getLocalTtsModel,
  getLocalTtsVoice,
  LOCAL_TTS_VOICES,
  localTtsModelDownloadBytes,
  localTtsSizeLabel,
} from '@/shared/platform/voice/tts/catalog';
import {
  cleanupLocalTtsStaging,
  getLegacyLocalTtsStorageBytes,
  getLocalTtsModelStatus,
  getLocalTtsModelStatuses,
  getLocalTtsStorageBytes,
  installLocalTtsModel,
  removeLegacyLocalTtsModels,
  removeLocalTtsModel,
} from '@/shared/platform/voice/tts/models';
import { releaseLocalTtsRuntime } from '@/shared/platform/voice/tts/runtime';
import type {
  LocalTtsModelId,
  LocalTtsModelStatus,
  LocalTtsVoiceId,
} from '@/shared/platform/voice/tts/types';
import { speakText, stopSpeaking } from '@/shared/platform/voice/speech-output';
import type { ChatPreferences } from '@/shared/preferences/opencode-preferences';

export function useTtsSetup({
  chatPreferences,
  rate,
  updateChatPreferences,
}: {
  chatPreferences: ChatPreferences;
  rate: number;
  updateChatPreferences: (patch: Partial<ChatPreferences>) => void;
}) {
  const { t } = useTranslation();
  const [statuses, setStatuses] = useState<Record<LocalTtsModelId, LocalTtsModelStatus>>(
    () => getLocalTtsModelStatuses(),
  );
  const [storageBytes, setStorageBytes] = useState(() => getLocalTtsStorageBytes());
  const [legacyStorageBytes, setLegacyStorageBytes] = useState(() => getLegacyLocalTtsStorageBytes());
  const [isInstallingModel, setIsInstallingModel] = useState<LocalTtsModelId>();
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [error, setError] = useState<string>();

  const refresh = useCallback(async () => {
    await cleanupLocalTtsStaging();
    setStatuses(getLocalTtsModelStatuses());
    setStorageBytes(getLocalTtsStorageBytes());
    setLegacyStorageBytes(getLegacyLocalTtsStorageBytes());
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate on-device playback status once on mount.
    void refresh();
  }, [refresh]);

  useEffect(() => () => {
    void stopSpeaking().catch(() => undefined);
  }, []);

  const install = useCallback(async (voiceId: LocalTtsVoiceId) => {
    const voice = getLocalTtsVoice(voiceId);
    if (!voice) {
      return;
    }
    setError(undefined);
    setIsInstallingModel(voice.modelId);
    try {
      await installLocalTtsModel(voice.modelId);
      await refresh();
    } catch (installError) {
      await refresh();
      setError(t(modelDownloadErrorMessageKey(installError)));
    } finally {
      setIsInstallingModel(undefined);
    }
  }, [refresh, t]);

  const remove = useCallback(async (voiceId: LocalTtsVoiceId) => {
    const voice = getLocalTtsVoice(voiceId);
    if (!voice) {
      return;
    }
    setError(undefined);
    await stopSpeaking().catch(() => undefined);
    await releaseLocalTtsRuntime().catch(() => undefined);
    try {
      await removeLocalTtsModel(voice.modelId);
      if (getLocalTtsVoice(chatPreferences.localTtsVoiceId)?.modelId === voice.modelId) {
        updateChatPreferences({
          localTtsVoiceId: undefined,
          ttsEngine: 'system',
        });
      }
      await refresh();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove the voice model.');
    }
  }, [chatPreferences.localTtsVoiceId, refresh, updateChatPreferences]);

  const removeLegacy = useCallback(async () => {
    setError(undefined);
    await stopSpeaking().catch(() => undefined);
    try {
      await removeLegacyLocalTtsModels();
      await refresh();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove the previous voice files.');
    }
  }, [refresh]);

  const select = useCallback(async (voiceId: LocalTtsVoiceId) => {
    const voice = getLocalTtsVoice(voiceId);
    if (!voice || getLocalTtsModelStatus(voice.modelId) !== 'ready') {
      setError(t('settings:voice.localTts.installFirst'));
      return;
    }
    setError(undefined);
    await stopSpeaking().catch(() => undefined);
    updateChatPreferences({
      localTtsVoiceId: voiceId,
      ttsEngine: 'local',
    });
  }, [t, updateChatPreferences]);

  const setEngine = useCallback(async (engine: 'system' | 'local') => {
    setError(undefined);
    if (engine === 'system') {
      await stopSpeaking().catch(() => undefined);
      updateChatPreferences({ ttsEngine: 'system' });
      return true;
    }

    const voice = getLocalTtsVoice(chatPreferences.localTtsVoiceId);
    if (!voice || getLocalTtsModelStatus(voice.modelId) !== 'ready') {
      setError(t('settings:voice.localTts.installFirst'));
      return false;
    }
    updateChatPreferences({ ttsEngine: 'local' });
    return true;
  }, [chatPreferences.localTtsVoiceId, t, updateChatPreferences]);

  const preview = useCallback(async (voiceId: LocalTtsVoiceId) => {
    const voice = getLocalTtsVoice(voiceId);
    if (!voice) {
      return;
    }
    setError(undefined);
    setIsPreviewing(true);
    try {
      const started = await speakText({
        language: voice.locale,
        onDone: () => setIsPreviewing(false),
        onEngineFallback: () => setError(t('settings:voice.localTts.fallbackToSystem')),
        onError: () => {
          setError(t('settings:voice.check.testFailed'));
          setIsPreviewing(false);
        },
        playback: { engine: 'local', voiceId },
        rate,
        text: voice.sampleText,
      });
      if (!started) {
        setIsPreviewing(false);
      }
    } catch {
      setError(t('settings:voice.check.testFailed'));
      setIsPreviewing(false);
    }
  }, [rate, t]);

  const activeVoice = getLocalTtsVoice(chatPreferences.localTtsVoiceId);
  return {
    activeVoice,
    error,
    install,
    isInstallingModel,
    isPreviewing,
    legacyPackId: chatPreferences.localTtsPackId && !activeVoice ? chatPreferences.localTtsPackId : undefined,
    legacyStorageBytes,
    preview,
    refresh,
    remove,
    removeLegacy,
    select,
    setEngine,
    sizeLabel: (bytes: number) => localTtsSizeLabel(bytes),
    storageBytes,
    voices: LOCAL_TTS_VOICES,
    voiceDownloadBytes: (voiceId: LocalTtsVoiceId) => {
      const voice = getLocalTtsVoice(voiceId);
      const model = voice ? getLocalTtsModel(voice.modelId) : undefined;
      return model ? localTtsModelDownloadBytes(model) : 0;
    },
    voiceStatus: (voiceId: LocalTtsVoiceId) => {
      const voice = getLocalTtsVoice(voiceId);
      return voice ? statuses[voice.modelId] : 'missing';
    },
  };
}
