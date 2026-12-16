import { UpdateBlockingSheet as OverlaySheet, UpdateBlockingWorkspaceSelect as WorkspaceSelect } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { useState } from 'react';
import { View } from 'react-native';

import { useTranslation } from 'react-i18next';
import { ServerPicker } from '@/features/connections/index';
import { useProjects } from '@/features/projects/context';
import { useWorkspaceProjects } from '@/features/projects/index';
import { useWorkspaces } from '@/runtime/workspace';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';
export function NewTerminalSheet({ target: initial, onClose, onCreate }: { target?: WorkspaceTarget; onClose: () => void; onCreate: (target: WorkspaceTarget) => Promise<unknown> }) {
  const { t } = useTranslation();
  const registry = useWorkspaces();
  const { groups } = useWorkspaceProjects();
  const multipleServers = groups.length > 1;
  const [target, setTarget] = useState(initial);
  const [serverPicker, setServerPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const server = groups.find((entry) => entry.id === target?.connectionId);
  const { activeProject } = useProjects();
  const chatServer = groups.find((entry) => entry.id === registry.focus?.connectionId)?.name;
  return <><OverlaySheet visible={!serverPicker} title={t('terminal:console.new')} testID="new-terminal-sheet" fitContent onClose={() => { if (!busy) onClose(); }}>
    <Text>{t('common:servers.newTerminalHint')}</Text>
    {multipleServers ? <Button testID="terminal-server-picker" variant="outline" disabled={busy} onPress={() => setServerPicker(true)}>
      <Text>{server?.name ?? t('common:servers.server')}</Text><Icon name="chevron-down" />
    </Button> : null}
    <WorkspaceSelect title={t('common:servers.projectContext')} value={target?.projectPath} testID="terminal-project-picker" disabled={busy || !server}
      options={server?.projects.map((entry) => ({ value: entry.path, label: entry.label, description: entry.path })) ?? []}
      onChange={(projectPath) => { if (target) setTarget({ ...target, projectPath }); }} />
    <Text  variant="label">{t('common:servers.workingDirectory')}</Text><Text style={{ fontFamily: 'monospace' }}>{target?.projectPath || '—'}</Text>
    <Text  variant="label">{t('common:servers.chatUnchanged', { name: `${multipleServers ? `${chatServer} / ` : ''}${activeProject?.label ?? ''}` })}</Text>
    {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    <View className={cn("flex-row justify-end gap-2")}><Button disabled={busy} onPress={onClose} variant={"ghost"}><Text>{t('common:actions.cancel')}</Text></Button>
      <Button testID="terminal-create-confirm" disabled={busy || !target?.projectPath || server?.status !== 'connected'} onPress={() => {
        if (!target) return; setBusy(true); setError(undefined);
        void onCreate(target).then(onClose).catch((reason) => setError(String(reason))).finally(() => setBusy(false));
      }} variant={"default"}>{busy ? <Spinner size="small" /> : null}<Text>{t('terminal:console.create')}</Text></Button></View>
  </OverlaySheet>
    <ServerPicker visible={serverPicker} value={target?.connectionId} onClose={() => setServerPicker(false)}
      onSelect={(connectionId) => setTarget({ connectionId, projectPath: '' })} />
  </>;
}
