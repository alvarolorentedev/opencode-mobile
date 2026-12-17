import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions, View } from 'react-native';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { ComposerCard, ComposerTextArea } from './composer-card';
import { ComposerPrimaryAction } from './composer-primary-action';

export type NewChatScopeControl = {
  id: 'server' | 'project' | 'workspace';
  title: string;
  value: string;
  disabled?: boolean;
  onPress: () => void;
};

const icons = { server: 'server-outline', project: 'folder-outline', workspace: 'source-branch' };
const ignoreSelection = () => undefined;

export function NewChatDock({ controls, draft, onChange, onSend, canSend, busy, status }: {
  controls: NewChatScopeControl[];
  draft: string;
  onChange: (draft: string) => void;
  onSend: () => void;
  canSend: boolean;
  busy: boolean;
  status?: { message: string; tone?: 'warning' | 'error' };
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { width, fontScale } = useWindowDimensions();
  const stack = width < 360 || fontScale > 1.3;
  const [focused, setFocused] = useState(false);

  return <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}>
    {status ? <Text testID="new-chat-status" accessibilityLiveRegion="polite" accessibilityRole={status.tone === 'error' ? 'alert' : undefined}
      variant="description" style={{ color: status.tone === 'error' ? palette.danger : status.tone === 'warning' ? palette.warning : palette.muted }}>
      {status.message}
    </Text> : null}
    <View style={{ flexDirection: 'row', flexWrap: stack ? 'wrap' : 'nowrap', gap: 6 }}>
      {controls.map(({ id, title, value, disabled, onPress }) => (
        <Button key={id} testID={`new-chat-${id}-picker`} accessibilityLabel={`${title}, ${value}`}
          disabled={busy || disabled} onPress={onPress} variant="ghost"
          style={{ flex: 1, flexBasis: stack ? 112 : 0, minWidth: 0, minHeight: 48, paddingVertical: 4, paddingHorizontal: 4,
            flexDirection: 'column', gap: 2, backgroundColor: palette.surface, borderColor: palette.border, borderWidth: 1 }}>
          <Icon name={icons[id]} size={16} color={palette.muted} />
          <Text variant="label" numberOfLines={1} style={{ maxWidth: '100%' }}>{value}</Text>
        </Button>
      ))}
    </View>
    <ComposerCard focused={focused} palette={palette} style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
      <View style={{ flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', paddingStart: 9 }}>
        <ComposerTextArea editable={!busy} focusRequest={0} onChangeText={onChange}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onSelectionChange={ignoreSelection}
          placeholder={t('chat:composer.messagePlaceholder')} placeholderTextColor={palette.muted}
          tint={palette.tint} style={{ color: palette.text }} value={draft} />
      </View>
      <ComposerPrimaryAction action="send" disabled={busy || !canSend} onPress={onSend} testID="new-chat-send" />
    </ComposerCard>
  </View>;
}
