import { UpdateBlockingSheet as OverlaySheet, UpdateBlockingWorkspaceSelect as WorkspaceSelect } from '@/features/updates/index';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { MISSION_FILTERS, type MissionFilter } from '@/shared/contracts/mission-control';
import { sessionKey, type SessionTarget, type WorkspaceTarget } from '@/shared/contracts/workspace';
import { ListRow } from '@/shared/ui/list-row';
import { APP_HEADER_TITLE_STYLE, HeaderTitle, ScreenHeader } from '@/shared/ui/screen-header';
import { Text } from '@/shared/ui/text';
import { useWorkspaces } from '@/runtime/workspace';
import { missionDashboardCounts } from '@/features/sessions/model/mission-control';
import type { MissionStatsHours } from '@/features/sessions/model/mission-stats';
import { useMissionStats } from '@/features/sessions/state/use-mission-stats';
import { MissionActivityChart } from '@/features/sessions/ui/mission-activity-chart';
import { MissionSessionRow, MissionSummary } from '@/features/sessions/ui/mission-cards';
import { MissionBackground } from '@/features/sessions/ui/mission-background';
import { MissionUsage } from '@/features/sessions/ui/mission-usage';
import { MissionAutomations } from '@/features/sessions/ui/mission-automations';
import { MissionContributionChart } from '@/features/sessions/ui/mission-contribution-chart';
import { MissionReviewSheet } from '@/features/sessions/ui/mission-review-sheet';
import { useMissionContributions } from '@/features/sessions/state/use-mission-contributions';
import { useMissionPlanProgress } from '@/features/sessions/state/use-mission-plan-progress';
import { useMissionAutomations } from '@/features/sessions/state/use-mission-automations';
import { useMissionUsage } from '@/features/sessions/state/use-mission-usage';

const ALL = '';
type Panel = MissionFilter | 'usage' | 'automations' | undefined;

function MissionPlanRow({ row, ...props }: Omit<ComponentProps<typeof MissionSessionRow>, 'progress'>) {
  const progress = useMissionPlanProgress(row.target, row.stale === true);
  return <MissionSessionRow {...props} row={row} progress={progress} />;
}

type WorkspaceHostProps = { target?: WorkspaceTarget; children: ReactNode };
function NativeWorkspace({ children }: WorkspaceHostProps) { return <>{children}</>; }

export function MissionControlScreen({ WorkspaceHost = NativeWorkspace }: { WorkspaceHost?: ComponentType<WorkspaceHostProps> }) {
  const { t } = useTranslation('chat');
  const router = useRouter();
  const visible = useIsFocused();
  const { filter: linkedFilter } = useLocalSearchParams<{ filter?: string }>();
  const { mission, navigate, focus } = useWorkspaces();
  const [server, setServer] = useState(ALL);
  const [project, setProject] = useState(ALL);
  const [panel, setPanel] = useState<Panel>();
  const [hours, setHours] = useState<MissionStatsHours>(24);
  const [refreshedAt, setRefreshedAt] = useState(0);
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<string>();
  useFocusEffect(useCallback(() => {
    if (!linkedFilter) return;
    const filter = MISSION_FILTERS.find((key) => key === linkedFilter);
    setPanel(filter);
    setServer(ALL);
    setProject(ALL);
    router.setParams({ filter: '' });
  }, [linkedFilter, router]));

  const multipleServers = mission.servers.length > 1;
  const selectedServer = multipleServers && mission.servers.some(({ id }) => id === server) ? server : ALL;
  const serverRows = useMemo(() => mission.rows.filter((row) => !selectedServer || row.target.connectionId === selectedServer), [mission.rows, selectedServer]);
  const projectOptions = useMemo(() => [...new Map(serverRows.map((row) => [row.projectKey, {
    value: row.projectKey, label: row.project, description: selectedServer ? undefined : row.server,
    connectionId: row.target.connectionId, projectId: row.projectId, directory: row.target.projectPath,
  }])).values()].sort((a, b) => a.label.localeCompare(b.label)), [selectedServer, serverRows]);
  const selectedProject = projectOptions.find(({ value }) => value === project);
  const rows = useMemo(() => selectedProject ? serverRows.filter((row) => row.projectKey === selectedProject.value) : serverRows, [selectedProject, serverRows]);
  const scopedServer = selectedProject?.connectionId ?? selectedServer;
  const pluginTarget = selectedProject
    ? { connectionId: selectedProject.connectionId, projectPath: selectedProject.directory }
    : !scopedServer || focus?.connectionId === scopedServer ? focus : serverRows.find((row) => row.target.connectionId === scopedServer)?.target;
  const servers = mission.servers.filter(({ id }) => !scopedServer || scopedServer === id);
  const counts = useMemo(() => missionDashboardCounts(rows, servers, selectedProject?.value), [rows, selectedProject?.value, servers]);
  const chart = useMissionStats(servers, selectedProject ? selectedProject.projectId ?? null : undefined, hours, visible, refreshedAt);
  const contributions = useMissionContributions(servers, selectedProject ? selectedProject.projectId ?? null : undefined, visible, refreshedAt);
  const usage = useMissionUsage(servers, visible);
  const automations = useMissionAutomations(servers, selectedProject, visible);
  const unknownZero = counts.incomplete || !servers.length;
  const statusCounts = {
    attention: counts.attention || !unknownZero ? counts.attention : '—',
    running: counts.running || !unknownZero ? counts.running : '—',
    failed: counts.failed || !unknownZero ? counts.failed : '—',
    completed: counts.done || !unknownZero ? counts.done : '—',
    automations: automations.count,
  };
  const statusRows = panel === 'failed' ? counts.failedRows : panel === 'completed' ? counts.doneRows : [];
  const serverRequests = panel === 'attention' && !selectedProject
    ? servers.filter(({ requests }) => requests > 0) : [];

  const open = async (target: SessionTarget) => {
    if (opening) return false;
    setOpening(sessionKey(target));
    setError(undefined);
    try {
      await navigate(target);
      setPanel(undefined);
      router.navigate('/');
      return true;
    } catch {
      setError(sessionKey(target));
      return false;
    } finally {
      setOpening(undefined);
    }
  };

  const activeChats = counts.runningSessions.length ? <View className="gap-1 px-3 pt-2">
    <Text variant="label" className="font-semibold text-muted-foreground">{t('mission.activeChats')}</Text>
    {counts.runningSessions.map((row) => <MissionPlanRow key={row.key} row={row} error={error === row.key}
      busy={opening === row.key} onOpen={() => { void open(row.target); }} />)}
  </View> : null;

  return <View className="flex-1 bg-background" testID="mission-control">
    <ScreenHeader>
      <HeaderTitle title={t('mission.title')} textStyle={APP_HEADER_TITLE_STYLE} />
    </ScreenHeader>
    <WorkspaceHost target={pluginTarget}>
    <ScrollView className="flex-1" contentContainerStyle={{ flexGrow: 1, gap: 8, paddingHorizontal: 16, paddingVertical: 8 }} testID="mission-dashboard-scroll">
      <View className="flex-row gap-2">
        {multipleServers ? <View className="flex-1 min-w-0">
          <WorkspaceSelect title={t('common:servers.allServers')} value={selectedServer} testID="mission-server-filter"
            options={[{ value: ALL, label: t('common:servers.allServers') }, ...mission.servers.map(({ id, name }) => ({ value: id, label: name }))]}
            onChange={(value) => { setServer(value); setProject(ALL); setRefreshedAt(Date.now()); }} />
        </View> : null}
        <View className="flex-1 min-w-0">
          <WorkspaceSelect title={t('common:servers.allProjects')} value={selectedProject?.value ?? ALL} testID="mission-project-filter"
            options={[{ value: ALL, label: t('common:servers.allProjects') }, ...projectOptions]}
            onChange={(value) => { setProject(value); setRefreshedAt(Date.now()); }} />
        </View>
      </View>
      <MissionSummary counts={statusCounts} onOpen={setPanel} onOpenAutomations={() => setPanel('automations')} />
      <MissionUsage usage={usage} open={visible && panel === 'usage'} onOpen={() => setPanel('usage')} onClose={() => setPanel(undefined)} />
      <MissionContributionChart {...contributions} />
      <MissionActivityChart hours={hours} onRangeChange={setHours} {...chart} />
    </ScrollView>
    </WorkspaceHost>

    <OverlaySheet visible={panel === 'attention'} title={t('mission.attention')} testID="mission-status-overlay" onClose={() => setPanel(undefined)} scrollable={false}>
      <FlatList style={{ flex: 1 }} data={rows.filter((row) => row.status === 'attention')} keyExtractor={(row) => row.key}
        ListHeaderComponent={<>
          {counts.incomplete ? <Text variant="description" className="text-warning">{t('mission.activityPartial')}</Text> : null}
          {serverRequests.map(({ id, name, requests, globalTarget }) => <ListRow key={id} title={t('mission.serverRequests', { name, count: requests })}
            description={globalTarget && error === globalTarget.key ? t('mission.openFailed') : undefined}
            onPress={globalTarget ? () => { void open(globalTarget.target); } : undefined} />)}
        </>}
        ListEmptyComponent={serverRequests.length ? undefined : <Text variant="description" className="py-5 text-muted-foreground">
          {counts.incomplete ? t('mission.checking') : t('mission.empty')}
        </Text>}
        renderItem={({ item }) => <MissionPlanRow row={item} error={error === item.key} busy={opening === item.key} onOpen={() => { void open(item.target); }} />} />
    </OverlaySheet>

    <MissionBackground servers={mission.servers} rows={mission.rows} selectedServer={selectedServer} selectedProject={selectedProject?.value}
      visible={panel === 'running'} onClose={() => setPanel(undefined)} beforeJobs={activeChats} incomplete={counts.incomplete} />
    {panel === 'failed' || panel === 'completed' ? <MissionReviewSheet key={panel} visible title={panel === 'completed' ? t('mission.done') : t('mission.failed')}
      rows={statusRows} servers={servers} incomplete={counts.incomplete} onOpen={open} onClose={() => setPanel(undefined)} /> : null}

    {visible && panel === 'automations' ? <MissionAutomations inventory={automations} onOpen={open}
      scope={{ connectionId: scopedServer || undefined, directory: selectedProject?.directory }} onClose={() => setPanel(undefined)} /> : null}
  </View>;
}
