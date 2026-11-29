import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { View } from 'react-native';

import { useCurrentSession, useSessionLibrary } from '@/features/sessions/context';

// Archived and moved states are server facts. The notice keeps the user in the
// transcript while making the safe exit obvious.
export function SessionStateNotice() {
  const { t } = useTranslation();
  const { activeSession, currentSessionId } = useCurrentSession();
  const { restoreSession } = useSessionLibrary();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!currentSessionId || !activeSession?.time.archived) return null;
  const restore = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await restoreSession(currentSessionId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('chat:archivedNotice.restoreFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className={cn(stylesClasses.stack)}>
      <View testID="chat-archived-notice" className={cn(stylesClasses.notice, 'bg-surface-alt border-border')}>
        <View className={cn(stylesClasses.copy)}>
          <Text className={cn('text-muted-foreground')} variant="label">{t('chat:archivedNotice.title')}</Text>
          <Text className={cn('text-muted-foreground')} variant="label">{t('chat:archivedNotice.hint')}</Text>
          {error ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{error}</Text> : null}
        </View>
        <Button testID="chat-archived-restore" accessibilityLabel={t('chat:archivedNotice.restore')} disabled={busy} onPress={() => void restore()} variant="outline" size="sm">
          {busy ? <Spinner size="small" /> : null}
          <Text>{t('chat:archivedNotice.restore')}</Text>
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
