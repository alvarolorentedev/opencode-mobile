import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { usePalette } from '@/shared/ui/theme/use-palette';

export function NewMessagesDivider() {
  const { t } = useTranslation();
  const palette = usePalette();
  return (
    <View testID="new-messages-divider" accessibilityRole="text" className={cn(stylesClasses.row)}>
      <View className={cn(stylesClasses.rule)} style={{ backgroundColor: palette.border }} />
      <Text className={cn('text-muted-foreground')} variant="label">{t('chat:content.newMessages')}</Text>
      <View className={cn(stylesClasses.rule)} style={{ backgroundColor: palette.border }} />
    </View>
  );
}

const stylesClasses = {
  row: 'flex-row items-center gap-2 px-3 py-1.5',
  rule: 'flex-1 h-px',
} as const;
