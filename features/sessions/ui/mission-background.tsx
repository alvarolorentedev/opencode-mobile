import { useTranslation } from 'react-i18next';
import { useMemo, useState } from 'react';

import type { MissionBackgroundError } from '@/shared/contracts/mission-control';
import type { BackgroundJob } from '@/shared/protocol/opencode/background-work';
import { ListRow } from '@/shared/ui/list-row';
import { Icon } from '@/shared/ui/icon';
import { useWorkspaces } from '@/runtime/workspace';

import type { MissionOverview, MissionRow } from '../model/mission-control';
import { backgroundJobKey, backgroundSessionKey } from '../model/background-work';
import { BackgroundWorkSheet, ShellOutputSheet } from './background-work';

type ScopedJob = BackgroundJob & { serverId: string; projectPath?: string };

const composite = (connectionId: string, sessionId: string) => `${connectionId}\u0000${sessionId}`;

export function MissionBackground({ servers, rows, selectedServer, selectedProject }: {
  servers: MissionOverview['servers'];
  rows: MissionRow[];
  selectedServer: string;
  selectedProject?: string;
}) {
  const { t } = useTranslation('chat');
  const { navigate } = useWorkspaces();
  const [visible, setVisible] = useState(false);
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
        || right.job.startedAt - left.job.startedAt || left.job.id.localeCompare(right.job.id));
  }, [rows, selectedProject, selectedServer, servers]);

  const running = scoped.filter(({ job }) => job.status === 'running');
  const backgrounds = [...new Map(scoped.flatMap(({ server }) => server.background ? [[server.id, { id: server.id, background: server.background }] as const] : [])).values()];
  const cancelling = new Set(backgrounds.flatMap(({ id, background }) => [...background.cancelling].map((jobId) => backgroundJobKey(id, jobId))));
  const unconfirmed = new Set(backgrounds.flatMap(({ id, background }) => [...background.unconfirmed].map((jobId) => backgroundJobKey(id, jobId))));
  const unsupported = new Set(backgrounds.flatMap(({ id, background }) => [...background.unsupported].map((jobId) => backgroundJobKey(id, jobId))));
  const cancelError = backgrounds.find(({ background }) => background.cancelError)?.background.cancelError as MissionBackgroundError | undefined;
  const ownerLabels = new Map(scoped.map(({ server, job, owner }) => [backgroundSessionKey(server.id, job.sessionId), owner?.title ?? job.title] as const));

  if (!running.length) return null;

  const openSession = (job: ScopedJob) => {
    if (!job.childSessionId || !job.projectPath) { setOpenFailed(true); return; }
    setOpenFailed(false);
    void navigate({ connectionId: job.serverId, projectPath: job.projectPath, sessionId: job.childSessionId })
      .catch(() => setOpenFailed(true));
  };
  const serverFor = (job: BackgroundJob) => servers.find((server) => server.id === (job as ScopedJob).serverId);

  return <>
    <ListRow testID="mission-background" title={t('background.title')}
      description={t('background.missionSummary', { count: running.length, sessions: new Set(running.map(({ server, job }) => backgroundSessionKey(server.id, job.sessionId))).size })}
      left={({ color }) => <Icon name="progress-clock" size={18} color={color} />}
      right={({ color }) => <Icon name="chevron-right" size={18} color={color} />}
      onPress={() => { setOpenFailed(false); setVisible(true); }} />
    <BackgroundWorkSheet<ScopedJob>
      visible={visible}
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
      onClose={() => setVisible(false)}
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
