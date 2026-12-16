import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';

import { STARTER_PROMPT_KEYS } from '@/features/chat/ui/chat-view-utils';
import { Text } from '@/shared/ui/text';
import type { Palette } from '@/shared/ui/theme/theme';

export function ChatStarter({ palette, onSelect }: { palette: Palette; onSelect: (prompt: string) => void }) {
  const { t } = useTranslation();
  return <View style={{ padding: 16, gap: 16 }}>
    <Text style={{ color: palette.text }} variant="display">{t('chat:starter.title')}</Text>
    <Text style={{ color: palette.muted }} variant="description">{t('chat:starter.description')}</Text>
    <View style={{ gap: 8 }}>
      {STARTER_PROMPT_KEYS.map((key) => <Pressable accessibilityRole="button" accessibilityLabel={t(key)} key={key}
        style={{ minHeight: 48, borderWidth: 1, borderColor: palette.border, borderRadius: 24,
          paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
        onPress={() => onSelect(key === 'chat:starter.prompts.implement' ? `${t(key)}\n${t('chat:starter.bugSymptoms')}` : t(key))}>
        <MaterialCommunityIcons name="lightning-bolt" size={18} color={palette.muted} />
        <Text style={{ color: palette.text }} variant="description">{t(key)}</Text>
      </Pressable>)}
    </View>
  </View>;
}
