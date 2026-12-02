import { cn } from '@/shared/ui/cn';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { CardContent, Card } from '@/shared/ui/card';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Pressable } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { getModelVariantLabel } from '@/features/ai/index';
import { NoticeCard, TranscriptMessage } from '@/features/chat/ui/chat-cards';
import { ActivityGroupRow } from '@/features/chat/ui/cards/activity-group';
import { CompactionDivider } from '@/features/chat/ui/cards/compaction-divider';
import { SubagentRow } from '@/features/chat/ui/cards/subagent-row';
import { NewMessagesDivider } from '@/features/chat/ui/content/new-messages-divider';
import { styles, stylesClasses } from '@/features/chat/ui/chat-view-styles';
import { getBackgroundActionForGroup, getBackgroundActionGroupKey, getCurrentTurnActivityKey, getEntryModelLabel, getPinnedActivityKey, STARTER_PROMPT_KEYS } from '@/features/chat/ui/chat-view-utils';
import { useChatBackgroundActions } from '@/features/sessions/index';
import { TranscriptSkeleton } from '@/features/chat/ui/content/transcript-skeleton';
import { useTranscriptTailSettle } from '@/features/chat/ui/content/use-transcript-tail-settle';
import { Colors } from '@/shared/ui/theme/theme';
import { useUnreadDivider } from '@/features/chat/ui/content/use-unread-divider';
import type { TranscriptEntry } from '@/shared/presentation/format';
import type { ActivityGroup, TranscriptRow } from '@/shared/presentation/transcript';

type Palette = typeof Colors.light;
type Connection = { status: 'idle' | 'connecting' | 'connected' | 'error'; message: string };

// A transient status occupies the same activity-row footprint while no real
// activity row exists (the start of a turn or a Messages-only transcript).
type ActivityStatusRow = { key: string; type: 'activityStatus'; label: string };
type DividerRow = { key: string; type: 'newMessages' };
type TranscriptListItem = TranscriptRow | ActivityStatusRow | DividerRow;

const ACTIVITY_STATUS_KEY = 'activity-status:session';
const noExpansionChange = () => undefined;
const ACTIVITY_STATUS_GROUP: ActivityGroup = {
  key: 'session-status',
  kind: 'activity',
  items: [],
  tools: [],
  callCount: 0,
  status: 'running',
};

function TranscriptRowFrame({ children, flatTranscript }: { children: ReactNode; flatTranscript: boolean }) {
  return <View style={[styles.transcriptItem, flatTranscript && styles.transcriptItemFlat]}>{children}</View>;
}

// Stable reference so FlashList does not treat every parent render as a prop
// change. Combined with the memoized TranscriptMessage rows this keeps
// streaming refreshes from re-rendering untouched rows. FlashList's own
// autoscroll is deliberately not enabled: it fires on content-size changes
// without knowing whether a finger is dragging, which pulls readers back to
// the tail. The transcript follows the tail itself so a drag always wins.
const MAINTAIN_VISIBLE_CONTENT_POSITION = {
  startRenderingFromBottom: true,
} as const;

// Treat the transcript as "reading history" once the viewport bottom is more
// than this many pixels from the content end; new content must not pull the
// user back to the newest message.
const TAIL_FOLLOW_THRESHOLD = 48;

type TranscriptListProps = {
  positionKey?: string;
  sessionIdentity?: string;
  positions?: Map<string, unknown>;
  activityRunning: boolean;
  activityStatusLabel?: string;
  reserveBottomSpace?: boolean;
  connection: Connection;
  copiedMessageId?: string;
  currentSessionId?: string;
  transcriptRows: TranscriptRow[];
  flatTranscript: boolean;
  hasMessages: boolean;
  hasOlderMessages: boolean;
  isBootstrappingChat: boolean;
  isLoadingOlderMessages: boolean;
  isRefreshingMessages: boolean;
  modelLabels?: ReadonlyMap<string, string>;
  onCopyMessage: (entry: TranscriptEntry) => void;
  onQuoteMessage: (entry: TranscriptEntry) => void;
  onForkMessage: (entry: TranscriptEntry) => void;
  onLoadOlderMessages: () => void;
  onOpenSubagent: (sessionID: string) => void;
  onRetryTranscript: () => void;
  onRevertMessage: (entry: TranscriptEntry) => void;
  onSelectStarterPrompt: (prompt: string) => void;
  onToggleSpeak: (entry: TranscriptEntry) => void;
  palette: Palette;
  pendingInteractions: number;
  speakingMessageId?: string;
  transcriptFontSize: number;
  transcriptReadError?: string;
};

export function TranscriptList({
  positionKey, sessionIdentity, positions,
  activityRunning,
  activityStatusLabel,
  reserveBottomSpace = false,
  connection,
  copiedMessageId,
  currentSessionId,
  transcriptRows,
  flatTranscript,
  hasMessages,
  hasOlderMessages,
  isBootstrappingChat,
  isLoadingOlderMessages,
  isRefreshingMessages,
  modelLabels,
  onCopyMessage,
  onQuoteMessage,
  onForkMessage,
  onLoadOlderMessages,
  onOpenSubagent,
  onRetryTranscript,
  onRevertMessage,
  onSelectStarterPrompt,
  onToggleSpeak,
  palette,
  pendingInteractions,
  speakingMessageId,
  transcriptFontSize,
  transcriptReadError,
}: TranscriptListProps) {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const background = useChatBackgroundActions();
  const identity = positionKey ?? currentSessionId ?? 'no-session';
  const transcriptRef = useRef<FlashListRef<TranscriptListItem>>(null);
  const followTailRef = useRef(true);
  const draggingRef = useRef(false);
  const lastOffsetRef = useRef(0);
  const { boundaryKey, markSeen } = useUnreadDivider({
    identity, sessionIdentity, positions, focused, followingTail: followTailRef, rows: transcriptRows,
  });
  const baseRows = useMemo<TranscriptListItem[]>(() => (
    activityStatusLabel
      ? [...transcriptRows, { key: ACTIVITY_STATUS_KEY, type: 'activityStatus', label: activityStatusLabel }]
      : transcriptRows
  ), [activityStatusLabel, transcriptRows]);
  const rows = useMemo<TranscriptListItem[]>(() => {
    if (!boundaryKey) return baseRows;
    const index = baseRows.findIndex((row) => row.key === boundaryKey);
    if (index < 0) return baseRows;
    return [...baseRows.slice(0, index), { key: `new-messages:${boundaryKey}`, type: 'newMessages' }, ...baseRows.slice(index)];
  }, [baseRows, boundaryKey]);
  const transcriptRowsRef = useRef<TranscriptListItem[]>(rows);
  const { cancelTailSettle, onViewportLayout, preserveFollowOnScroll, settleToTail } = useTranscriptTailSettle({
    focused, transcriptRef, transcriptRowsRef, followTailRef, draggingRef,
  });
  const previousRowCountRef = useRef(rows.length);
  const [detached, setDetached] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [expandedActivityKeys, setExpandedActivityKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [pinnedActivityKey, setPinnedActivityKey] = useState<string>();
  useLayoutEffect(() => {
    transcriptRowsRef.current = rows;
  });
  // Retained workspaces restore history; first visits start at the newest message.
  useLayoutEffect(() => {
    cancelTailSettle();
    draggingRef.current = false;
    const saved = positions?.get(identity) as { follow: boolean; offset: number } | undefined;
    const followsTail = saved?.follow ?? true;
    followTailRef.current = followsTail;
    lastOffsetRef.current = saved?.offset ?? 0;
    previousRowCountRef.current = transcriptRowsRef.current.length;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a retained scroll position changes the visible affordance.
    setDetached(!followsTail);
    setUnseen(false);
    // A new session must not inherit the previous transcript's expanded runs.
    setExpandedActivityKeys((current) => (current.size > 0 ? new Set() : current));
    // The pinned copy belongs to the previous session's scroll position.
    setPinnedActivityKey(undefined);
  }, [cancelTailSettle, identity, positions]);
  const setActivityExpanded = useCallback((key: string, expanded: boolean) => {
    setExpandedActivityKeys((current) => {
      if (current.has(key) === expanded) return current;
      const next = new Set(current);
      if (expanded) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  // A long expanded run keeps its level-one header reachable: while the run
  // covers the viewport top, render a pinned copy that collapses it in place.
  const updatePinnedActivity = useCallback(() => {
    let next: string | undefined;
    if (expandedActivityKeys.size > 0) {
      try {
        const list = transcriptRef.current;
        if (list) {
          next = getPinnedActivityKey(
            transcriptRowsRef.current.filter((row) => row.type !== 'newMessages'),
            expandedActivityKeys,
            lastOffsetRef.current,
            list.getFirstItemOffset(),
            (index) => list.getLayout(index),
          );
        }
      } catch {
        // FlashList may not have a layout manager yet during early restore.
        next = undefined;
      }
    }
    setPinnedActivityKey((current) => (current === next ? current : next));
  }, [expandedActivityKeys]);
  useEffect(() => {
    updatePinnedActivity();
  }, [rows, updatePinnedActivity]);
  const collapsePinnedActivity = useCallback(() => {
    const key = pinnedActivityKey;
    if (!key) return;
    const index = transcriptRowsRef.current.findIndex((row) => row.type === 'activity' && row.group.key === key);
    setActivityExpanded(key, false);
    setPinnedActivityKey(undefined);
    if (index < 0) return;
    requestAnimationFrame(() => {
      const list = transcriptRef.current;
      if (list) void list.scrollToIndex({ index, viewPosition: 0, animated: false }).catch(() => undefined);
    });
  }, [pinnedActivityKey, setActivityExpanded]);
  // Follow additions only while the user is parked at the bottom; FlashList's
  // maintainVisibleContentPosition keeps the visible position otherwise. Group
  // content grows without adding rows, so include the detail count.
  useEffect(() => {
    if (rows.length === 0 || isLoadingOlderMessages) return;
    if (followTailRef.current) settleToTail();
  }, [identity, isLoadingOlderMessages, rows, settleToTail]);
  useEffect(() => {
    const grew = rows.length > previousRowCountRef.current;
    previousRowCountRef.current = rows.length;
    if (!followTailRef.current && grew) {
      setUnseen(true);
    } else if (followTailRef.current) {
      setUnseen(false);
    }
  }, [rows]);
  const restorePosition = useCallback(() => {
    if (transcriptRowsRef.current.length === 0) return;
    if (followTailRef.current) {
      settleToTail();
      updatePinnedActivity();
      return;
    }
    if (lastOffsetRef.current > 0) {
      transcriptRef.current?.scrollToOffset({ offset: lastOffsetRef.current, animated: false });
    }
    updatePinnedActivity();
  }, [settleToTail, updatePinnedActivity]);

  // Android detaches inactive tab screens, so returning to the tab can leave the
  // recycled list at offset 0 or undrawn until something forces a layout.
  useEffect(() => {
    if (!focused) return;
    restorePosition();
    transcriptRef.current?.recomputeViewableItems();
  }, [focused, restorePosition]);

  // Same protection when the app returns from the background or a locked screen.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') restorePosition();
    });
    return () => subscription.remove();
  }, [restorePosition]);

  const applyScrollPosition = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>, gestureSettled = false) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    lastOffsetRef.current = contentOffset.y;
    const preserveFollow = preserveFollowOnScroll(layoutMeasurement.height) && !gestureSettled;
    // While a finger is down, a drag always wins even if it is still inside the
    // tail strip; otherwise a streaming update re-arms follow and cancels it.
    const atTail = contentSize.height - (contentOffset.y + layoutMeasurement.height) <= TAIL_FOLLOW_THRESHOLD;
    const followsTail = !draggingRef.current && (preserveFollow ? followTailRef.current : atTail);
    followTailRef.current = followsTail;
    setDetached(!followsTail);
    if (followsTail) {
      setUnseen(false);
      markSeen();
    }
    positions?.set(identity, { offset: lastOffsetRef.current, follow: followsTail });
    updatePinnedActivity();
  }, [identity, markSeen, positions, preserveFollowOnScroll, updatePinnedActivity]);

  const handleScrollBeginDrag = useCallback(() => {
    draggingRef.current = true;
    followTailRef.current = false;
    cancelTailSettle();
    positions?.set(identity, { offset: lastOffsetRef.current, follow: false });
  }, [cancelTailSettle, identity, positions]);

  const handleScrollSettled = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    draggingRef.current = false;
    applyScrollPosition(event, true);
  }, [applyScrollPosition]);

  const jumpToLatest = useCallback(() => {
    followTailRef.current = true;
    setDetached(false);
    setUnseen(false);
    positions?.set(identity, { offset: lastOffsetRef.current, follow: true });
    markSeen();
    settleToTail();
  }, [identity, markSeen, positions, settleToTail]);

  // While the session runs, the current turn's newest activity run remains the
  // visible progress anchor even after its own tools complete.
  const lastActivityKey = useMemo(() => getCurrentTurnActivityKey(transcriptRows), [transcriptRows]);
  const backgroundGroupKey = getBackgroundActionGroupKey(transcriptRows, background.move?.detailId, Boolean(activityStatusLabel));
  const extraData = useMemo(() => ({ activityStatusLabel, copiedMessageId, speakingMessageId, activityRunning, lastActivityKey, modelLabels, expandedActivityKeys, background }), [activityStatusLabel, copiedMessageId, speakingMessageId, activityRunning, lastActivityKey, modelLabels, expandedActivityKeys, background]);
  const pinnedRow = pinnedActivityKey
    ? rows.find((row) => row.type === 'activity' && row.group.key === pinnedActivityKey)
    : undefined;

  return (
    <View className={cn(stylesClasses.transcriptContainer)} onLayout={onViewportLayout}>
      <FlashList
      key={identity}
      ref={transcriptRef}
      data={rows}
      style={styles.scroll}
      contentContainerStyle={[
        styles.content,
        pendingInteractions > 0 ? { paddingBottom: 110 } : null,
        reserveBottomSpace ? { paddingBottom: Math.max(pendingInteractions > 0 ? 110 : 0, 60) } : null,
      ]}
      extraData={extraData}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      keyExtractor={(row) => row.key}
      maintainVisibleContentPosition={MAINTAIN_VISIBLE_CONTENT_POSITION}
      onLoad={restorePosition}
      onMomentumScrollBegin={handleScrollBeginDrag}
      onMomentumScrollEnd={handleScrollSettled}
      onScroll={applyScrollPosition}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollEndDrag={handleScrollSettled}
      scrollEventThrottle={16}
      onStartReached={hasOlderMessages ? onLoadOlderMessages : undefined}
      onStartReachedThreshold={0.5}
      renderItem={({ item: row }) => {
        if (row.type === 'activityStatus') {
          return (
            <TranscriptRowFrame flatTranscript={flatTranscript}>
              <ActivityGroupRow
                expanded={false}
                flat={flatTranscript}
                fontSize={transcriptFontSize}
                group={ACTIVITY_STATUS_GROUP}
                onExpandedChange={noExpansionChange}
                palette={palette}
                statusLabel={row.label}
                backgroundAction={getBackgroundActionForGroup(background.move, backgroundGroupKey, ACTIVITY_STATUS_GROUP.key)}
              />
            </TranscriptRowFrame>
          );
        }

        if (row.type === 'activity') {
          return (
            <TranscriptRowFrame flatTranscript={flatTranscript}>
              <ActivityGroupRow
                expanded={expandedActivityKeys.has(row.group.key)}
                flat={flatTranscript}
                fontSize={transcriptFontSize}
                group={row.group}
                onExpandedChange={(expanded) => setActivityExpanded(row.group.key, expanded)}
                palette={palette}
                sessionRunning={activityRunning && row.key === lastActivityKey}
                backgroundAction={getBackgroundActionForGroup(background.move, backgroundGroupKey, row.group.key)}
              />
            </TranscriptRowFrame>
          );
        }

        if (row.type === 'subagent') {
          return (
            <TranscriptRowFrame flatTranscript={flatTranscript}>
              <SubagentRow detail={row.detail} flat={flatTranscript} onPress={onOpenSubagent} palette={palette} />
            </TranscriptRowFrame>
          );
        }

        if (row.type === 'compaction') {
          return (
            <TranscriptRowFrame flatTranscript={flatTranscript}>
              <CompactionDivider detail={row.detail} palette={palette} />
            </TranscriptRowFrame>
          );
        }

        if (row.type === 'newMessages') {
          return (
            <TranscriptRowFrame flatTranscript={flatTranscript}>
              <NewMessagesDivider />
            </TranscriptRowFrame>
          );
        }

        const entry = row.entry;
        return (
          <TranscriptRowFrame flatTranscript={flatTranscript}>
            {entry.noticeKind === 'plugin' ? (
              <NoticeCard
                copied={copiedMessageId === entry.id}
                entry={entry}
                flat={flatTranscript}
                fontSize={transcriptFontSize}
                onCopy={onCopyMessage}
              />
            ) : (
              <TranscriptMessage
                canSpeak={entry.role === 'assistant' && !entry.notice && Boolean(entry.text.trim())}
                copied={copiedMessageId === entry.id}
                entry={entry}
                flat={flatTranscript}
                fontSize={transcriptFontSize}
                modelLabel={getEntryModelLabel(
                  entry,
                  modelLabels,
                  entry.model?.variant ? getModelVariantLabel(entry.model.variant, t) : undefined,
                )}
                onCopy={onCopyMessage}
                onQuote={onQuoteMessage}
                onFork={entry.role === 'user' ? onForkMessage : undefined}
                onRevert={entry.role === 'user' ? onRevertMessage : undefined}
                onToggleSpeak={onToggleSpeak}
                speaking={speakingMessageId === entry.id}
              />
            )}
          </TranscriptRowFrame>
        );
      }}
      ListHeaderComponent={(
        <View>
          {isLoadingOlderMessages ? (
            <View style={{ alignItems: 'center', paddingVertical: 12 }}>
              <Spinner color={palette.tint} />
            </View>
          ) : null}
          {connection.status === 'error' ? (
            <Card style={[styles.noticeCard, styles.transcriptItem, { backgroundColor: palette.surface }]}><CardContent><Text style={{ color: palette.text }} variant="title">{t('chat:content.connectionIssue')}</Text><Text style={{ color: palette.muted }} variant="description">{connection.message}</Text></CardContent></Card>
          ) : null}
        </View>
      )}
      ListEmptyComponent={
        (isBootstrappingChat || (currentSessionId && isRefreshingMessages)) && !hasMessages ? (
          <TranscriptSkeleton palette={palette} />
        ) : currentSessionId && transcriptReadError !== undefined && !hasMessages ? (
          <Card style={[styles.emptyCard, { backgroundColor: palette.surface }]}><CardContent style={styles.emptyContent}><Text style={{ color: palette.text }} variant="title">{t('chat:content.transcriptErrorTitle')}</Text><Text style={{ color: palette.muted }} variant="description">{t('chat:content.transcriptErrorDescription')}</Text>{transcriptReadError.trim() ? <Text selectable style={{ color: palette.muted }} variant="label">{transcriptReadError}</Text> : null}<Button onPress={onRetryTranscript} variant="outline"><Text>{t('chat:content.retryTranscript')}</Text></Button></CardContent></Card>
        ) : currentSessionId && hasOlderMessages ? (
          <Card style={[styles.emptyCard, { backgroundColor: palette.surface }]}><CardContent style={styles.emptyContent}><Text style={{ color: palette.text }} variant="title">{t('chat:content.loadEarlier')}</Text><Text style={{ color: palette.muted }} variant="description">{t('chat:content.loadEarlierDescription')}</Text><Button onPress={onLoadOlderMessages} disabled={isLoadingOlderMessages} variant="outline">{isLoadingOlderMessages ? <Spinner size="small" /> : null}<Text>{t('chat:content.loadEarlierAction')}</Text></Button></CardContent></Card>
        ) : currentSessionId && hasMessages ? null : (
          <Card style={[styles.emptyCard, { backgroundColor: palette.surface }]}><CardContent style={styles.emptyContent}><Text style={[styles.emptyTitle, { color: palette.text }]} variant="display">{t('chat:starter.title')}</Text><Text style={{ color: palette.muted }} variant="description">{t('chat:starter.description')}</Text><View style={styles.promptStack}>
                {STARTER_PROMPT_KEYS.map((key) => (
                  <Pressable accessibilityRole="button" accessibilityLabel={t(key)} key={key} style={[styles.promptCard, { borderColor: palette.border, backgroundColor: palette.background }]} onPress={() => onSelectStarterPrompt(key === 'chat:starter.prompts.implement' ? `${t(key)}\n${t('chat:starter.bugSymptoms')}` : t(key))}><View style={styles.promptCardInner}>
                      <MaterialCommunityIcons name="lightning-bolt" size={18} color={palette.text} />
                      <Text style={{ color: palette.text }} variant="description">{t(key)}</Text>
                    </View></Pressable>
                ))}
              </View></CardContent></Card>
        )
      }
      />
      {detached && rows.length > 0 ? (
        <View pointerEvents="box-none" style={styles.jumpToLatestWrap}>
          <Button testID="chat-jump-to-latest" onPress={jumpToLatest} variant="default"><Icon name={"arrow-down"} size={20} /><Text>{unseen ? t('chat:content.newMessages') : t('chat:content.jumpToLatest')}</Text></Button>
        </View>
      ) : null}
      {pinnedRow && pinnedRow.type === 'activity' && expandedActivityKeys.has(pinnedRow.group.key) ? (
        <View pointerEvents="box-none" style={[styles.pinnedActivity, { backgroundColor: palette.background, paddingHorizontal: 8 }]}>
          <ActivityGroupRow
            expanded
            headerOnly
            fontSize={transcriptFontSize}
            group={pinnedRow.group}
            onExpandedChange={collapsePinnedActivity}
            palette={palette}
            pinned
            sessionRunning={activityRunning && pinnedRow.key === lastActivityKey}
            backgroundAction={getBackgroundActionForGroup(background.move, backgroundGroupKey, pinnedRow.group.key)}
          />
        </View>
      ) : null}
    </View>
  );
}
