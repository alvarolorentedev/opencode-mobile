import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MissionBackgroundError } from '@/shared/contracts/mission-control';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { useWorkspaces } from '@/runtime/workspace';
import type { ReactNode } from 'react';

import type { MissionOverview, MissionRow } from '../model/mission-control';
import { backgroundJobKey, backgroundSessionKey } from '../model/background-work';
import { BackgroundWorkSheet, ShellOutputSheet } from './background-work';
import { compareStrings } from '@/shared/utilities/compare-labels';

type ScopedJob = BackgroundJob & { serverId: string; projectPath?: string };

const composite = (connectionId: string, sessionId: string) => `${connectionId}\u0000${sessionId}`;

export function MissionBackground({ servers, rows, selectedServer, selectedProject, visible, onClose, beforeJobs, incomplete }: {
  servers: MissionOverview['servers'];
  rows: MissionRow[];
  selectedServer: string;
  selectedProject?: string;
  visible: boolean;
  onClose: () => void;
  beforeJobs?: ReactNode;
  incomplete: boolean;
}) {
  const { t } = useTranslation('chat');
  const { navigate } = useWorkspaces();
  const [output, setOutput] = useState<ScopedJob>();
  const [openFailed, setOpenFailed] = useState(false);

  const scoped = useMemo(() => {
    const owners = new Map(rows.map((row) => [composite(row.target.connectionId, row.target.sessionId), row]));
    return servers
      .filter((server) => !selectedServer || server.id === selectedServer)
      .flatMap((server) => (server.background?.jobs ?? []).map((job) => ({
        job: { ...job, serverId: server.id, projectPath: owners.get(composite(server.id, job.sessionId))?.target.projectPath } as ScopedJob,
        server,
        owner: owners.get(composite(server.id, job.sessionId)),
      })))
      .filter(({ owner }) => !selectedProject || owner?.projectKey === selectedProject)
      .sort((left, right) => Number(right.job.status === 'running') - Number(left.job.status === 'running')
        || right.job.startedAt - left.job.startedAt || compareStrings(left.job.id, right.job.id));
  }, [rows, selectedProject, selectedServer, servers]);

  const backgrounds = [...new Map(scoped.flatMap(({ server }) => server.background ? [[server.id, { id: server.id, background: server.background }] as const] : [])).values()];
  const cancelling = new Set(backgrounds.flatMap(({ id, background }) => [...background.cancelling].map((jobId) => backgroundJobKey(id, jobId))));
  const unconfirmed = new Set(backgrounds.flatMap(({ id, background }) => [...background.unconfirmed].map((jobId) => backgroundJobKey(id, jobId))));
  const unsupported = new Set(backgrounds.flatMap(({ id, background }) => [...background.unsupported].map((jobId) => backgroundJobKey(id, jobId))));
  const cancelError = backgrounds.find(({ background }) => background.cancelError)?.background.cancelError as MissionBackgroundError | undefined;
  const ownerLabels = new Map(scoped.map(({ server, job, owner }) => [backgroundSessionKey(server.id, job.sessionId), owner?.title ?? job.title] as const));

  const openSession = (job: ScopedJob) => {
    const child = rows.find((row) => row.target.connectionId === job.serverId && row.target.sessionId === job.childSessionId);
    if (child) {
      void navigate(child.target).catch(() => setOpenFailed(true));
      return;
    }
    if (!job.childSessionId || !job.projectPath) { setOpenFailed(true); return; }
    setOpenFailed(false);
    void navigate({ connectionId: job.serverId, projectPath: job.projectPath, sessionId: job.childSessionId })
      .catch(() => setOpenFailed(true));
  };
  const serverFor = (job: BackgroundJob) => servers.find((server) => server.id === (job as ScopedJob).serverId);
  const close = () => {
    setOpenFailed(false);
    onClose();
  };

  return <>
    <BackgroundWorkSheet<ScopedJob>
      visible={visible}
      beforeJobs={beforeJobs}
      statusNote={incomplete ? t('mission.activityPartial') : undefined}
      jobs={scoped.map(({ job }) => job)}
      jobKey={(job) => backgroundJobKey(job.serverId, job.id)}
      jobIdentity={(job) => backgroundJobKey(job.serverId, job.id)}
      loading={backgrounds.some(({ background }) => background.loading)}
      error={backgrounds.some(({ background }) => background.error)}
      openFailed={openFailed}
      ownerLabel={(job) => ownerLabels.get(backgroundSessionKey(job.serverId, job.sessionId))}
      cancelling={cancelling}
      unconfirmed={unconfirmed}
      cancelSupported={(job) => (serverFor(job)?.background?.cancelSupported ?? false) && !unsupported.has(backgroundJobKey(job.serverId, job.id))}
      {...(cancelError ? { cancelError } : {})}
      onCancel={(job) => serverFor(job)?.background?.cancel(job)}
      onOpenSession={openSession}
      onViewOutput={(job) => setOutput(job)}
      canViewOutput={(job) => Boolean(job.projectPath)}
      onRefresh={() => backgrounds.forEach(({ background }) => background.refresh())}
      onClose={close}
      testID="mission-background-sheet"
    />
    <ShellOutputSheet
      visible={Boolean(output)}
      job={output}
      readOutput={(input, signal) => {
        const server = output ? serverFor(output) : undefined;
        return output && server?.background
          ? server.background.readOutput(output, output.projectPath, input, signal)
          : Promise.reject(new Error('No shell output selected.'));
      }}
      onClose={() => setOutput(undefined)}
    />
  </>;
}
