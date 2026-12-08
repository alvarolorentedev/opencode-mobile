import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { View } from 'react-native';

export function SessionMovedNotice({ moved, onOpen }: {
  moved?: { sessionId: string; directory: string };
  onOpen: (directory: string, sessionId: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!moved) return null;
  const open = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onOpen(moved.directory, moved.sessionId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('chat:movedNotice.openFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className={cn(stylesClasses.stack)}>
      <View testID="chat-moved-notice" className={cn(stylesClasses.notice, 'bg-surface-alt border-border')}>
        <View className={cn(stylesClasses.copy)}>
          <Text className={cn('text-muted-foreground')} variant="label">{t('chat:movedNotice.title')}</Text>
          <Text className={cn('text-muted-foreground')} variant="label">{t('chat:movedNotice.hint', { directory: moved.directory })}</Text>
          {error ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{error}</Text> : null}
        </View>
        <Button testID="chat-moved-open" disabled={busy} onPress={() => void open()} variant="outline" size="sm">
          <Text>{t('chat:movedNotice.open')}</Text>
        </Button>
      </View>
    </View>
  );
}

const stylesClasses = {
  stack: 'px-2 pt-1.5',
  notice: 'flex-row items-center gap-2 border rounded-[10px] p-2.5',
  copy: 'flex-1 gap-0.5',
} as const;
