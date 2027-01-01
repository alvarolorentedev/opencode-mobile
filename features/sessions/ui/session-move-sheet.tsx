import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { View } from 'react-native';

import { ProjectDirectoryPicker, ProjectOptions, useWorkspaceProjects } from '@/features/projects/index';
import type { LibrarySession } from '@/features/sessions/model/workspace-library';

export function SessionMoveSheet({ visible, row, onClose, onMove }: {
  visible: boolean;
  row?: LibrarySession;
  onClose: () => void;
  onMove: (destination: string) => Promise<{ confirmed: boolean }>;
}) {
  const { t } = useTranslation();
  const { groups, listDirectories } = useWorkspaceProjects();
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [blocked, setBlocked] = useState(false);
  if (!row) return null;
  const group = groups.find((entry) => entry.id === row.connectionId);
  const current = row.projectPath;
  const selected = destination || current;
  const move = async () => {
    if (busy || blocked || selected === current) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await onMove(selected);
      if (result.confirmed) onClose();
      else {
        setBlocked(true);
        setError(t('chat:sessionMove.unconfirmed'));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('chat:sessionMove.failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <OverlaySheet visible={visible} title={t('chat:sessionMove.title')} testID="session-move-sheet" scrollable onClose={onClose}>
      <View className={cn('gap-3')}>
        <View className={cn('gap-1')}>
          <Text variant="label" className={cn('text-muted-foreground')}>{t('chat:sessionMove.current')}</Text>
          <Text selectable>{current}</Text>
        </View>
        <Text className={cn('text-muted-foreground')} variant="label">{t('chat:sessionMove.hint')}</Text>
        {group?.projects.length ? (
          <View className={cn('gap-2')}>
            <Text variant="title">{t('chat:sessionMove.knownProjects')}</Text>
            <ProjectOptions projects={group.projects} activePath={current} onSelect={(path) => { setDestination(path); setBlocked(false); setError(undefined); }} />
          </View>
        ) : null}
        <ProjectDirectoryPicker
          startPath={current}
          scrollable={false}
          testID="session-move-directory-picker"
          confirmAccessibilityLabel={t('chat:sessionMove.selectFolder')}
          loadDirectories={(path, signal) => listDirectories(row.connectionId, current, path, signal)}
          onConfirm={(path) => { setDestination(path); setBlocked(false); setError(undefined); }}
        />
        <View className={cn('gap-1')}>
          <Text variant="label" className={cn('text-muted-foreground')}>{t('chat:sessionMove.destination')}</Text>
          <Text selectable>{selected}</Text>
        </View>
        {error ? <Text accessibilityRole="alert" className={cn('text-destructive')}>{error}</Text> : null}
        <Button testID="session-move-confirm" disabled={busy || blocked || selected === current} onPress={() => void move()} variant="default">
          {busy ? <Spinner size="small" /> : null}
          <Text>{t('chat:sessionMove.confirm')}</Text>
        </Button>
      </View>
    </OverlaySheet>
  );
}
