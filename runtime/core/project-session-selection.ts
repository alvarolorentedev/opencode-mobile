import type { Session } from '@/shared/protocol/opencode/types';
import type { ShellState } from './store';

export function rememberNavigation({ scopeKey, sessionId, lastOpenedSession, setLastOpenedSession }: {
  scopeKey: string;
  sessionId?: string;
  lastOpenedSession?: ShellState['lastOpenedSession'];
  setLastOpenedSession: (value: NonNullable<ShellState['lastOpenedSession']>) => void;
}) {
  if (lastOpenedSession?.scopeKey === scopeKey && lastOpenedSession.sessionId === sessionId) return;
  setLastOpenedSession(sessionId ? { scopeKey, sessionId } : { scopeKey });
}

export function rememberOpenedSession({ scopeKey, currentSessionId, lastOpenedSession, setLastOpenedSession }: {
  scopeKey: string;
  currentSessionId?: string;
  lastOpenedSession?: ShellState['lastOpenedSession'];
  setLastOpenedSession: (value: NonNullable<ShellState['lastOpenedSession']>) => void;
}) {
  if (!currentSessionId) return;
  rememberNavigation({ scopeKey, sessionId: currentSessionId, lastOpenedSession, setLastOpenedSession });
}

export function rememberedSessionForWorkspace(lastOpenedSession: ShellState['lastOpenedSession'], workspaceKey: string) {
  return lastOpenedSession?.scopeKey === workspaceKey ? lastOpenedSession.sessionId : undefined;
}

export function canRememberOpenedSession({ focused, sessionId, explicit, sessionsComplete, sessionExists }: {
  focused: boolean;
  sessionId?: string;
  explicit: boolean;
  sessionsComplete: boolean;
  sessionExists: boolean;
}) {
  return focused && Boolean(sessionId) && (explicit || (sessionsComplete && sessionExists));
}

export function reconcileProjectSessionSelection({ sessions, sessionsComplete = true, currentSessionId, explicitSessionId, setCurrentSessionId, clearExplicitSessionId }: {
  sessions: (Pick<Session, 'id'> & { time?: Session['time'] })[];
  sessionsComplete?: boolean;
  currentSessionId?: string;
  explicitSessionId?: string;
  setCurrentSessionId: (id?: string) => void;
  clearExplicitSessionId: () => void;
}) {
  // An explicit selection can arrive before the project catalog catches up.
  if (explicitSessionId && sessions.some(({ id }) => id === explicitSessionId)) clearExplicitSessionId();
  if (!sessionsComplete) return;
  if (currentSessionId && explicitSessionId !== currentSessionId && !sessions.some(({ id }) => id === currentSessionId)) {
    setCurrentSessionId(sessions.find((session) => !session.time?.archived)?.id);
  }
}
