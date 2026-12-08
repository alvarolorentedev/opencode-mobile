import { useIsFocused } from 'expo-router';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

import { BackgroundWorkSheet, ShellOutputSheet, useBackgroundOwnerTitle } from './background-work';
import { useBackgroundWork } from '../state/use-background-work';
import { useConnectionSessions } from '../state/use-connection-sessions';
import { useCurrentSession } from '../context';
import { useWorkspaces } from '@/runtime/workspace';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import type { BackgroundActionError } from '../model/background-work';

export type ChatBackgroundActions = {
  running: number;
  open: () => void;
  move?: { detailId: string; moving: boolean; error?: BackgroundActionError; onPress: () => void };
};

const EMPTY_ACTIONS: ChatBackgroundActions = { running: 0, open: () => undefined };
const ChatBackgroundContext = createContext(EMPTY_ACTIONS);

export function useChatBackgroundActions() {
  return useContext(ChatBackgroundContext);
}

export function ChatBackgroundWork({ children, messages, sessionId, running }: { children: ReactNode; messages: readonly SessionMessageRecord[]; sessionId?: string; running: boolean }) {
  const focused = useIsFocused();
  const { activeSession } = useCurrentSession();
  const sessions = useConnectionSessions();
  const { navigate } = useWorkspaces();
  const work = useBackgroundWork({
    visible: focused,
    running,
    sessionId,
    messages,
    sessions,
    directory: activeSession?.directory,
  });
  const [sheetVisible, setSheetVisible] = useState(false);
  const [output, setOutput] = useState<BackgroundJob>();
  const [openFailed, setOpenFailed] = useState(false);
  const ownerTitle = useBackgroundOwnerTitle(work.jobs, sessions);
  const { canMove, foregroundShell, moveError, moveToBackground, moving, summary } = work;

  const openSession = (job: BackgroundJob) => {
    if (!job.childSessionId) return;
    setOpenFailed(false);
    void navigate({
      connectionId: work.connectionId,
      projectPath: activeSession?.directory ?? '',
      sessionId: job.childSessionId,
    }).catch(() => setOpenFailed(true));
  };

  const open = useCallback(() => { setOpenFailed(false); setSheetVisible(true); }, []);
  const actions = useMemo<ChatBackgroundActions>(() => ({
    running: summary.running,
    open,
    ...(canMove && foregroundShell ? { move: {
      detailId: foregroundShell.detailId,
      moving,
      error: moveError,
      onPress: () => { void moveToBackground(); },
    } } : {}),
  }), [canMove, foregroundShell, moveError, moveToBackground, moving, open, summary.running]);

  return <>
    <ChatBackgroundContext.Provider value={actions}>
      {children}
      <BackgroundWorkSheet
        visible={sheetVisible}
        jobs={work.familyJobs}
        loading={work.loading}
        error={work.error}
        openFailed={openFailed}
        ownerLabel={(job) => ownerTitle(job.sessionId)}
        cancelling={work.cancelling}
        unconfirmed={work.unconfirmed}
        cancelSupported={(job) => work.canCancel && !work.unsupported.has(job.id)}
        cancelError={work.cancelError}
        moveError={work.moveError}
        onCancel={(job) => void work.cancel(job)}
        onOpenSession={openSession}
        onViewOutput={(job) => setOutput(job)}
        onRefresh={() => void work.refresh()}
        onClose={() => setSheetVisible(false)}
      />
      <ShellOutputSheet
        visible={Boolean(output)}
        job={output}
        readOutput={(input, signal) => output
          ? work.readOutput(output, input, signal)
          : Promise.reject(new Error('No shell output selected.'))}
        onClose={() => setOutput(undefined)}
      />
    </ChatBackgroundContext.Provider>
  </>;
}
