import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { useProjectCheckouts } from '@/features/projects/state/use-project-checkouts';
import { WorkspacePicker } from '@/features/projects/ui/workspace-picker';
import { useWorkspaces } from '@/runtime/workspace';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';

export function WorktreeSwitcher({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const registry = useWorkspaces();
  const { activeProject, checkouts, activeCheckout, worktrees, refreshWorktrees, removeWorktree } = useProjectCheckouts();
  const [managing, setManaging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => { void refreshWorktrees().catch(() => undefined); }, [refreshWorktrees]);

  async function select(directory: string) {
    if (busy) return;
    if (directory === activeCheckout?.directory) { onClose(); return; }
    const connectionId = registry.focus?.connectionId;
    if (!connectionId) { setError(t('project:errors.refreshProject')); return; }
    setBusy(true);
    try { await registry.activate({ connectionId, projectPath: directory }); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : t('project:errors.refreshProject')); }
    finally { setBusy(false); }
  }
  function remove(directory: string) {
    setBusy(true); setError(undefined);
    void removeWorktree(directory).catch((reason) => setError(reason instanceof Error ? reason.message : t('project:errors.removeWorktree')))
      .finally(() => setBusy(false));
  }
  if (!managing) return <WorkspacePicker checkouts={checkouts} selected={activeCheckout?.directory}
    context={activeProject?.label} busy={busy} error={error || worktrees.error}
    onClose={onClose} onManage={checkouts.some((entry) => !entry.isMain) ? () => setManaging(true) : undefined}
    onConfirm={(choice) => { if ('directory' in choice) void select(choice.directory); }} />;
  return <OverlaySheet visible fullScreen title={t('project:worktrees.manageTitle')} onClose={() => { if (!busy) setManaging(false); }}>
    {error || worktrees.error ? <Text accessibilityRole="alert" className="text-destructive">{error || worktrees.error}</Text> : null}
    {checkouts.filter((entry) => !entry.isMain).map((entry) => {
      const current = entry.directory === activeCheckout?.directory;
      return <View key={entry.directory} className="flex-row items-center">
        <ListRow className="flex-1" title={entry.name} description={[entry.branch, entry.directory].filter(Boolean).join(' · ')} />
        <Button variant="ghost" size="icon" disabled={busy || current} accessibilityLabel={t('project:worktrees.removeLabel', { name: entry.name })}
          onPress={() => remove(entry.directory)}><Icon name="delete-outline" /></Button>
      </View>;
    })}
    <Button variant="outline" onPress={() => setManaging(false)} disabled={busy}><Text>{t('common:actions.done')}</Text></Button>
  </OverlaySheet>;
}
