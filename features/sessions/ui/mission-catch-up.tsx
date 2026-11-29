import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import type { MissionOverview, MissionRow } from '../model/mission-control';
import { buildCatchUpQueue, catchUpIsSkipped, catchUpSkip, startCatchUpVisit, type CatchUpEntry, type CatchUpVisit } from '../model/catch-up';
import { formatRelativeTime } from '@/shared/presentation/format';
import type { SessionTarget } from '@/shared/contracts/workspace';
import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';

export function MissionCatchUp({ rows, servers, onOpen }: {
  rows: MissionRow[];
  servers: MissionOverview['servers'];
  onOpen: (target: SessionTarget) => Promise<boolean>;
}) {
  const { t } = useTranslation('chat');
  const palette = usePalette();
  const [visible, setVisible] = useState(false);
  const [visit, setVisit] = useState<CatchUpVisit>(startCatchUpVisit);
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState<string>();

  const eligible = buildCatchUpQueue(rows);
  const queue = eligible.filter((entry) => !catchUpIsSkipped(visit, entry));
  // The entry point follows the observed queue. An open visit stays mounted
  // after its last row is skipped or reviewed so it can show the completion
  // state and reset skips on close.
  if (!eligible.length && !visible) return null;

  const skip = (entry: CatchUpEntry) => setVisit((current) => catchUpSkip(current, entry));
  const reviewed = async (entry: CatchUpEntry) => {
    if (entry.row.idle === undefined || pending) return;
    const server = servers.find((item) => item.id === entry.row.target.connectionId);
    if (!server?.markViewed) { setFailed(entry.row.key); return; }
    setFailed(undefined);
    setPending(entry.row.key);
    try {
      if (await server.markViewed(entry.row.target.sessionId, entry.row.idle)) skip(entry);
      else setFailed(entry.row.key);
    } finally {
      setPending(undefined);
    }
  };

  return <>
    <ListRow testID="mission-catch-up" title={t('catchUp.title')}
      description={t('catchUp.summary', { count: eligible.length })}
      left={({ color }) => <Icon name="inbox-outline" size={18} color={color} />}
      right={({ color }) => <Icon name="chevron-right" size={18} color={color} />}
      onPress={() => { setFailed(undefined); setVisit(startCatchUpVisit()); setVisible(true); }} />
    <OverlaySheet visible={visible} title={t('catchUp.title')} testID="mission-catch-up-sheet" onClose={() => { setVisible(false); setVisit(startCatchUpVisit()); }}>
      <View className={cn("gap-1")}>
        <Text className={cn("text-muted-foreground")} variant="label">{t('catchUp.hint')}</Text>
        {queue.map((entry) => <View key={entry.row.key} className={cn("gap-1 border-border border-b pb-2")} testID="catch-up-row">
          <Text className={cn("text-foreground")} numberOfLines={1} variant="title">{entry.row.title || t('library.untitledChat')}</Text>
          <Text className={cn("text-muted-foreground")} variant="description">
            {[t(`catchUp.reason.${entry.reason}`), entry.row.project, formatRelativeTime(entry.row.updatedAt)].join(' · ')}
          </Text>
          {failed === entry.row.key ? <Text className={cn("text-destructive")} variant="label">{t('catchUp.markFailed')}</Text> : null}
          <View className={cn("flex-row flex-wrap justify-end gap-1")}>
            {entry.reason !== 'attention' ? (pending === entry.row.key
              ? <ActivityIndicator size="small" color={palette.muted} />
              : <Button disabled={Boolean(pending)} onPress={() => void reviewed(entry)} size="sm" variant="ghost" testID={`catch-up-reviewed-${entry.row.key}`}><Text>{t('catchUp.markReviewed')}</Text></Button>) : null}
            <Button disabled={Boolean(pending)} onPress={() => skip(entry)} size="sm" variant="ghost" testID={`catch-up-skip-${entry.row.key}`}><Text>{t('catchUp.skip')}</Text></Button>
            <Button disabled={Boolean(pending)} onPress={() => { void onOpen(entry.row.target); }} size="sm" variant="outline" testID={`catch-up-open-${entry.row.key}`}><Text>{t('common:actions.open')}</Text></Button>
          </View>
        </View>)}
        {!queue.length ? <Text className={cn("text-muted-foreground")} variant="description">{t('catchUp.empty')}</Text> : null}
      </View>
    </OverlaySheet>
  </>;
}
