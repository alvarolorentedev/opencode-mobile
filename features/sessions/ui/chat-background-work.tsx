import { useIsFocused } from 'expo-router';
import { useState } from 'react';

import { BackgroundWorkBar, BackgroundWorkSheet, ShellOutputSheet, useBackgroundOwnerTitle } from './background-work';
import { useBackgroundWork } from '../state/use-background-work';
import { useConnectionSessions } from '../state/use-connection-sessions';
import { useCurrentSession } from '../context';
import { useWorkspaces } from '@/runtime/workspace';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import type { SessionMessageRecord } from '@/shared/presentation/format';

export function ChatBackgroundWork({ messages, sessionId, running }: { messages: readonly SessionMessageRecord[]; sessionId?: string; running: boolean }) {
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

  const openSession = (job: BackgroundJob) => {
    if (!job.childSessionId) return;
    setOpenFailed(false);
    void navigate({
      connectionId: work.connectionId,
      projectPath: activeSession?.directory ?? '',
      sessionId: job.childSessionId,
    }).catch(() => setOpenFailed(true));
  };

  return <>
    <BackgroundWorkBar
      running={work.summary.running}
      canMove={work.canMove}
      moving={work.moving}
      error={work.moveError}
      onOpen={() => { setOpenFailed(false); setSheetVisible(true); }}
      onMove={() => void work.moveToBackground()}
    />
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
  </>;
}
