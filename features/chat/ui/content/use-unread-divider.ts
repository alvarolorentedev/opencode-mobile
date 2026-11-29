import { useCallback, useEffect, useMemo, useState } from 'react';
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
  const [seenByKey, setSeenByKey] = useState<Record<string, string | undefined>>({});
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  // The map is keyed by session, so switching sessions never borrows the
  // previous marker while the new key is hydrating.
  const effectiveSeenKey = storageKey in seenByKey
    ? seenByKey[storageKey]
    : positions?.get(storageKey) as string | undefined;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!focused || !appActive || !followingTail.current) return;
    const next = nextSeenKey(rows);
    if (!next || next === effectiveSeenKey) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the tail advances the local seen marker.
    setSeenByKey((current) => ({ ...current, [storageKey]: next }));
    positions?.set(storageKey, next);
  }, [appActive, effectiveSeenKey, focused, followingTail, positions, rows, storageKey]);
  const boundaryKey = useMemo(() => resolveUnreadBoundary(rows, effectiveSeenKey), [rows, effectiveSeenKey]);
  const markSeen = useCallback(() => {
    const next = nextSeenKey(rows);
    if (!next) return;
    setSeenByKey((current) => ({ ...current, [storageKey]: next }));
    positions?.set(storageKey, next);
  }, [positions, rows, storageKey]);
  return { boundaryKey, markSeen };
}
