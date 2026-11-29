import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { TranscriptRow } from '@/shared/presentation/transcript';
import { nextSeenKey, resolveUnreadBoundary } from '@/features/chat/model/unread-divider';

export function useUnreadDivider({
  identity,
  sessionIdentity,
  positions,
  focused,
  followingTail,
  rows,
}: {
  identity: string;
  sessionIdentity?: string;
  positions?: Map<string, unknown>;
  focused: boolean;
  followingTail: { readonly current: boolean };
  rows: readonly TranscriptRow[];
}) {
  const storageKey = `seen:${sessionIdentity ?? identity}`;
  const [seenKey, setSeenKey] = useState<string | undefined>(() => positions?.get(storageKey) as string | undefined);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const storageRef = useRef(storageKey);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (storageRef.current === storageKey) return;
    storageRef.current = storageKey;
    setSeenKey(positions?.get(storageKey) as string | undefined);
  }, [positions, storageKey]);
  useEffect(() => {
    if (!focused || !appActive || !followingTail.current) return;
    const next = nextSeenKey(rows);
    if (!next || next === seenKey) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the tail advances the local seen marker.
    setSeenKey(next);
    positions?.set(storageKey, next);
  }, [appActive, focused, followingTail, positions, rows, seenKey, storageKey]);
  const boundaryKey = useMemo(() => resolveUnreadBoundary(rows, seenKey), [rows, seenKey]);
  const markSeen = useCallback(() => {
    const next = nextSeenKey(rows);
    if (!next) return;
    setSeenKey(next);
    positions?.set(storageKey, next);
  }, [positions, rows, storageKey]);
  return { boundaryKey, markSeen };
}
