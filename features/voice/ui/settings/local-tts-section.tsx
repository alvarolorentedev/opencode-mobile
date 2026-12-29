import { UpdateBlockingSettingSelectField as SettingSelectField } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { Icon } from '@/shared/ui/icon';
import { FieldDescription } from '@/shared/ui/text-field';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';

import {
  getLocalTtsModel,
  getLocalTtsVoice,
  isLocalTtsVoiceLanguageCompatible,
} from '@/shared/platform/voice/tts/catalog';
import type { LocalTtsVoiceId } from '@/shared/platform/voice/tts/types';
import type { ChatPreferences } from '@/shared/preferences/opencode-preferences';
import type { useTtsSetup } from '@/features/voice/ui/use-tts-setup';
import { type Palette } from '@/shared/ui/settings/setting-rows';

export function LocalTtsSection({ chatPreferences, initialVoiceId, onSelected, palette, ttsSetup }: {
  chatPreferences: ChatPreferences; initialVoiceId?: LocalTtsVoiceId; onSelected: () => void;
  palette: Palette; ttsSetup: ReturnType<typeof useTtsSetup>;
}) {
  const { t } = useTranslation();
  const [voiceId, setVoiceId] = useState<LocalTtsVoiceId>(
    initialVoiceId ?? ttsSetup.activeVoice?.id ?? ttsSetup.voices[0].id,
  );
  const voice = getLocalTtsVoice(voiceId) ?? ttsSetup.voices[0];
  const model = getLocalTtsModel(voice.modelId)!;
  const status = ttsSetup.voiceStatus(voice.id);
  const installing = Boolean(ttsSetup.isInstallingModel);
  const size = ttsSetup.sizeLabel(ttsSetup.voiceDownloadBytes(voice.id));
  const languageUnsupported = !isLocalTtsVoiceLanguageCompatible(voice, chatPreferences.speechLocale);
  return <View className={cn(stylesClasses.section)}>
    <Text className={cn("text-muted-foreground")} variant="body">{t('settings:voice.localTts.description')}</Text>
    <SettingSelectField compact label={t('settings:voice.localTts.title')} palette={palette} disabled={installing} selectedValue={voice.id} valueLabel={`${voice.label} · ${voice.languageLabel}`}
      options={ttsSetup.voices.map((item) => ({ value: item.id, label: `${item.label} · ${item.languageLabel}`, description: `${ttsSetup.sizeLabel(ttsSetup.voiceDownloadBytes(item.id))} · ${t(ttsSetup.voiceStatus(item.id) === 'ready' ? 'settings:voice.localTts.installed' : 'settings:voice.localTts.notInstalled')}` }))}
      onValueChange={(value) => setVoiceId(value as LocalTtsVoiceId)} />
    <Text className={cn("text-foreground")} variant="description">{t(status === 'ready' ? 'settings:voice.localTts.installed' : status === 'unsupported' ? 'common:labels.unavailable' : installing ? 'settings:voice.localTts.installing' : 'settings:voice.localTts.notInstalled')}{' '}· {size}</Text>
    <Text className={cn("text-muted-foreground")} variant="description">{t('settings:voice.localTts.pocketDescription')}</Text>
    {ttsSetup.legacyPackId ? <FieldDescription invalid={false}>{t('settings:voice.localTts.legacyUnavailable')}</FieldDescription> : null}
    {status === 'missing' || status === 'installing' ? <Button disabled={installing} onPress={() => void ttsSetup.install(voice.id)} variant="default">{installing ? <Spinner size="small" /> : null}<Text>{t('settings:voice.localTts.download', { size })}</Text></Button> : null}
    {status === 'ready' ? <>
      <Button disabled={installing} onPress={async () => { await ttsSetup.select(voice.id); onSelected(); }} variant="default"><Text>{t('settings:voice.localTts.use')}</Text></Button>
      <View className={cn(stylesClasses.actions)}>
        <Button disabled={ttsSetup.isPreviewing} onPress={() => void ttsSetup.preview(voice.id)} variant="outline">{ttsSetup.isPreviewing ? <Spinner size="small" /> : null}<Icon name={"play"} size={20} /><Text>{t('settings:voice.localTts.preview')}</Text></Button>
        <Button disabled={installing} onPress={() => void ttsSetup.remove(voice.id)} variant="ghost"><Text>{t('common:actions.remove')}</Text></Button>
      </View>
    </> : null}
    {ttsSetup.error ? <FieldDescription accessibilityLiveRegion="polite" invalid={true}>{ttsSetup.error}</FieldDescription> : null}
    {languageUnsupported ? <FieldDescription invalid={false}>{t('settings:voice.localTts.languageMismatch', { language: voice.languageLabel })}</FieldDescription> : null}
    <Text className={cn("text-muted-foreground")} variant="label">{t('settings:voice.localTts.sharedModel')}</Text>
    <Text className={cn("text-muted-foreground")} variant="label">{t('settings:voice.localTts.downloadHint')}</Text>
    <View className={cn(stylesClasses.actions)}>
      <Button onPress={() => void Linking.openURL(model.license.url)} variant="ghost"><Text>{model.license.label}</Text></Button>
      <Button onPress={() => void Linking.openURL(voice.license.url)} variant="ghost"><Text>{voice.license.label}</Text></Button>
    </View>
    {ttsSetup.storageBytes > 0 ? <Text className={cn("text-muted-foreground")} variant="label">{t('settings:voice.localTts.storage', { size: ttsSetup.sizeLabel(ttsSetup.storageBytes) })}</Text> : null}
    {ttsSetup.legacyStorageBytes > 0 ? <>
      <Text className={cn("text-muted-foreground")} variant="label">{t('settings:voice.localTts.legacyStorage', { size: ttsSetup.sizeLabel(ttsSetup.legacyStorageBytes) })}</Text>
      <Button onPress={() => void ttsSetup.removeLegacy()} variant="ghost"><Text>{t('settings:voice.localTts.removeLegacy')}</Text></Button>
    </> : null}
  </View>;
}

const stylesClasses = {
  "section": "gap-4",
  "actions": "flex-row flex-wrap gap-2"
} as const;
