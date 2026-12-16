import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ChatPromptInput } from '@/features/chat/ui/chat-prompt-input';
import { usePalette } from '@/shared/ui/theme/use-palette';

// The draft is transferred to the new session's composer after creation.
export function NewChatPrompt({ value, onChange, editable }: {
  value: string; onChange: (value: string) => void; editable: boolean;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  return <View className="rounded-[20px] border border-border bg-surface px-4 py-3 mt-3">
    <ChatPromptInput value={value} onChangeText={onChange} editable={editable}
      focusRequest={0} onSelectionChange={() => undefined} placeholder={t('chat:composer.placeholder')}
      placeholderTextColor={palette.muted} tint={palette.tint} scrollEnabled
      style={{ minHeight: 48, maxHeight: 160, color: palette.text, fontSize: 16 }} />
  </View>;
}
