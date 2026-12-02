import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import type { MissionOverview, MissionRow } from '@/features/sessions/model/mission-control';
import { formatRelativeTime } from '@/shared/presentation/format';
import type { SessionTarget } from '@/shared/contracts/workspace';
import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';

type ReviewServer = MissionOverview['servers'][number];
type Snapshot = { key: string; sessionId: string; idle: number; connectionId: string; revision: number | undefined };

export function MissionReviewSheet({ visible, title, rows, servers, incomplete, onOpen, onClose }: {
  visible: boolean;
  title: string;
  rows: MissionRow[];
  servers: ReviewServer[];
  incomplete: boolean;
  onOpen: (target: SessionTarget) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(() => new Set());
  const generation = useRef(0);
  const current = useRef({ rows, servers, visible });
  const visibleRows = useMemo(() => rows.filter((row) => !confirmed.has(identity(row))), [confirmed, rows]);

  useEffect(() => { current.current = { rows, servers, visible }; }, [rows, servers, visible]);
  useEffect(() => () => {
    generation.current += 1;
    current.current.visible = false;
  }, []);

  const snapshot = (row: MissionRow): Snapshot | undefined => {
    if (row.idle === undefined) return undefined;
    const server = current.current.servers.find(({ id }) => id === row.target.connectionId);
    if (!server?.markViewed) return undefined;
    return { key: row.key, sessionId: row.target.sessionId, idle: row.idle, connectionId: server.id, revision: server.revision };
  };

  const stillCurrent = (item: Snapshot) => current.current.visible
    && current.current.rows.some((row) => row.key === item.key && row.idle === item.idle)
    && current.current.servers.some((server) => server.id === item.connectionId && server.revision === item.revision && server.markViewed);

  const mark = async (item: Snapshot, token: number) => {
    if (token !== generation.current || !stillCurrent(item)) return false;
    const server = current.current.servers.find(({ id }) => id === item.connectionId);
    if (!server?.markViewed) return false;
    const success = await server.markViewed(item.sessionId, item.idle);
    if (token !== generation.current || !current.current.visible) return false;
    if (success) {
      setConfirmed((existing) => new Set(existing).add(`${item.key}:${item.idle}`));
      setErrors((existing) => new Set([...existing].filter((key) => key !== item.key)));
      return true;
    }
    setErrors((existing) => new Set(existing).add(item.key));
    return false;
  };

  const reviewOne = async (row: MissionRow) => {
    const item = snapshot(row);
    if (!item || busy) return;
    const token = generation.current;
    setErrors((existing) => new Set([...existing].filter((key) => key !== row.key)));
    setBusy(true);
    await mark(item, token);
    if (token === generation.current) setBusy(false);
  };

  const reviewAll = async () => {
    const batch = visibleRows.flatMap((row) => {
      const item = snapshot(row);
      return item ? [item] : [];
    });
    const token = generation.current;
    setBusy(true);
    for (const item of batch) {
      if (token !== generation.current || !current.current.visible) break;
      await mark(item, token);
    }
    if (token === generation.current) setBusy(false);
  };

  const closed = () => {
    generation.current += 1;
    setBusy(false);
    onClose();
  };

  return <OverlaySheet visible={visible} title={title} testID="mission-review-sheet" onClose={closed} scrollable={false}>
    <View className="flex-1 min-h-0 gap-2">
      {incomplete ? <Text variant="description" className="px-3 text-warning">{t('mission.activityPartial')}</Text> : null}
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8 }}>
        {visibleRows.map((row) => {
          const canReview = row.idle !== undefined && Boolean(servers.find((server) => server.id === row.target.connectionId)?.markViewed);
          return <View key={row.key} className={cn('gap-1 border-border border-b py-2')} testID="mission-review-row">
            <Text variant="title" className="text-foreground">{row.title || t('library.untitledChat')}</Text>
            <Text variant="description" className="text-muted-foreground">
              {[row.project, servers.length > 1 ? row.server : undefined, formatRelativeTime(row.updatedAt)].filter(Boolean).join(' · ')}
            </Text>
            {errors.has(row.key) ? <Text variant="label" className="text-destructive">{t('mission.reviewFailed')}</Text> : null}
            {!canReview ? <Text variant="label" className="text-muted-foreground">{t('mission.reviewUnavailable')}</Text> : null}
            <View className="flex-row justify-end gap-1">
              <Button testID={`mission-review-open-${row.target.sessionId}`} disabled={busy} onPress={() => void onOpen(row.target)} size="sm" variant="ghost"><Text>{t('mission.openChat')}</Text></Button>
              <Button testID={`mission-review-mark-${row.target.sessionId}`} disabled={busy || !canReview} onPress={() => void reviewOne(row)} size="sm" variant="outline"><Text>{t('catchUp.markReviewed')}</Text></Button>
            </View>
          </View>;
        })}
        {!visibleRows.length ? <Text variant="description" className="py-5 text-center text-muted-foreground">
          {rows.length || confirmed.size ? t('mission.allReviewed') : incomplete ? t('mission.checking') : t('mission.empty')}
        </Text> : null}
      </ScrollView>
      {visibleRows.some((row) => row.idle !== undefined && servers.some((server) => server.id === row.target.connectionId && server.markViewed))
        ? <View className="border-border border-t px-3 pt-2">
          <Button disabled={busy} onPress={() => void reviewAll()} variant="outline" testID="mission-review-all">
            <Text>{busy ? t('mission.reviewing') : t('mission.reviewAll')}</Text>
          </Button>
        </View> : null}
    </View>
  </OverlaySheet>;
}

function identity(row: MissionRow) {
  return `${row.key}:${row.idle}`;
}
