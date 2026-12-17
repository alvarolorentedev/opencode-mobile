import type { Session } from '@/shared/protocol/opencode/types';
import type { ShellState } from './store';

export function rememberOpenedSession({ scopeKey, currentSessionId, lastOpenedSession, setLastOpenedSession }: {
  scopeKey: string;
  currentSessionId?: string;
  lastOpenedSession?: ShellState['lastOpenedSession'];
  setLastOpenedSession: (value: NonNullable<ShellState['lastOpenedSession']>) => void;
}) {
  if (!currentSessionId || (lastOpenedSession?.scopeKey === scopeKey && lastOpenedSession.sessionId === currentSessionId)) return;
  setLastOpenedSession({ scopeKey, sessionId: currentSessionId });
}

export function reconcileProjectSessionSelection({ sessions, currentSessionId, explicitSessionId, setCurrentSessionId, clearExplicitSessionId }: {
  sessions: (Pick<Session, 'id'> & { time?: Session['time'] })[];
  currentSessionId?: string;
  explicitSessionId?: string;
  setCurrentSessionId: (id?: string) => void;
  clearExplicitSessionId: () => void;
}) {
  // An explicit selection can arrive before the project catalog catches up.
  if (currentSessionId && explicitSessionId !== currentSessionId && !sessions.some(({ id }) => id === currentSessionId)) {
    setCurrentSessionId(sessions.find((session) => !session.time?.archived)?.id);
  }
  if (explicitSessionId && sessions.some(({ id }) => id === explicitSessionId)) clearExplicitSessionId();
}
