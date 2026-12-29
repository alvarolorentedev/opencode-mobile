import { cn } from '@/shared/ui/cn';
import { ListRow } from '@/shared/ui/list-row';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { LANGUAGE_OPTIONS } from '@/shared/i18n/settings-options';
import { useSpeechVoices } from '@/features/voice/index';
import { LOCAL_COMMAND_MODELS } from '@/shared/platform/voice/local-wake-word/model-constants';
import { getLocalTtsVoice, isLocalTtsVoiceLanguageCompatible } from '@/shared/platform/voice/tts/catalog';
import { getNormalizedServerUrl } from '@/shared/contracts/server-url';
import { getVisibleModels } from '@/features/ai/index';
import { useCapabilities } from '@/features/ai/context';
import { useConnection } from '@/features/connections/context';
import { useWorkspacePreferences } from '@/runtime/workspace';
import { useProjects } from '@/features/projects/context';
import { usePalette } from '@/shared/ui/theme/use-palette';

export function SetupSummary() {
  const { t } = useTranslation();
  const palette = usePalette();
  const { settings, connection, serverCapabilities } = useConnection();
  const { activeProject } = useProjects();
  const { availableModels, configuredProviders } = useCapabilities();
  const { chatPreferences } = useWorkspacePreferences();
  const { voices } = useSpeechVoices();
  const voiceLabel = voices.find((voice) => voice.id === chatPreferences.speechVoiceId)?.label || t('settings:voice.voiceSelect.automatic');
  const localVoice = getLocalTtsVoice(chatPreferences.localTtsVoiceId);
  const localCompatible = localVoice && isLocalTtsVoiceLanguageCompatible(localVoice, chatPreferences.speechLocale);
  const playbackLabel = chatPreferences.ttsEngine === 'local' && localVoice && localCompatible
    ? `${t('settings:voice.mode.local')} · ${localVoice.label} · ${localVoice.languageLabel}`
    : chatPreferences.ttsEngine === 'local'
      ? t('settings:voice.localTts.fallbackToSystem')
      : `${t('settings:voice.mode.system')} · ${voiceLabel}`;
  const connected = connection.status === 'connected';
  const models = getVisibleModels(availableModels, configuredProviders, chatPreferences.enabledModelIds);
  const language = LANGUAGE_OPTIONS.find((option) => option.value === chatPreferences.language)?.label ?? t('common:labels.systemDefault');
  const none = t('common:labels.none');
  const rows = [
    { id: 'server', label: t('onboarding:ready.server'), value: connected ? getNormalizedServerUrl(settings.serverUrl) : t('onboarding:ready.serverMissing') },
    { id: 'project', label: t('onboarding:ready.project'), value: connected && activeProject ? `${activeProject.label} · ${activeProject.path}` : t('onboarding:ready.projectMissing') },
    ...(connected ? [
      { id: 'providers', label: t('onboarding:ready.providers'), value: configuredProviders.map((provider) => provider.label).join(', ') || none },
      { id: 'models', label: t('onboarding:ready.enabledModels'), value: models.map((model) => `${model.label} · ${model.providerLabel}`).join('\n') || none },
    ] : []),
    { id: 'language', label: t('settings:language.title'), value: language },
    { id: 'opening-screen', label: t('settings:general.openingScreen'), value: t(chatPreferences.openingScreen === 'mission' ? 'chat:mission.title' : 'common:tabs.chat') },
    ...(connected && serverCapabilities.promptDeliveryAvailable ? [
      { id: 'delivery', label: t('settings:providers.promptDelivery.label'), value: t(`settings:providers.promptDelivery.${chatPreferences.promptDelivery || 'steer'}.label`) },
    ] : []),
    { id: 'voice-input', label: t('onboarding:voice.input'), value: chatPreferences.voiceWakeMode === 'local' ? `${t('settings:voice.mode.local')} · ${LOCAL_COMMAND_MODELS[chatPreferences.localCommandModel].label}` : t('settings:voice.mode.system') },
    { id: 'voice-playback', label: t('onboarding:voice.playback'), value: playbackLabel },
    { id: 'voice-wake-required', label: t('onboarding:voice.wakeRequired'), value: t(chatPreferences.wakePhraseRequired ? 'common:labels.enabled' : 'common:labels.off') },
    { id: 'voice-confirm', label: t('onboarding:voice.confirm'), value: t(chatPreferences.confirmVoiceCommands ? 'common:labels.enabled' : 'common:labels.off') },
    { id: 'voice-autoplay', label: t('onboarding:voice.autoPlay'), value: t(chatPreferences.autoPlayAssistantReplies ? 'common:labels.enabled' : 'common:labels.off') },
    { id: 'response-style', label: t('onboarding:voice.responses'), value: t(`settings:voice.responseScope.${chatPreferences.responseScope}.label`) },
    { id: 'next-actions', label: t('settings:voice.nextActions.title'), value: t(chatPreferences.includeNextActions ? 'common:labels.enabled' : 'common:labels.off') },
  ];

  return (
    <View className={cn(stylesClasses.card, "bg-surface border-border")}>
      {rows.map((row, index) => (
        <ListRow key={row.id} testID={`onboarding-summary-${row.id}`} title={row.label} description={row.value} titleStyle={{ color: palette.muted, fontSize: 13 }} descriptionStyle={{ color: palette.text }} style={index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border } : undefined}></ListRow>
      ))}
    </View>
  );
}

const stylesClasses = {
  "card": "rounded-[16px] border overflow-hidden"
} as const;
