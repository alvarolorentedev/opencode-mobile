import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import type { ProjectCheckout } from '@/shared/protocol/opencode/project';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Text } from '@/shared/ui/text';
import { TextField } from '@/shared/ui/text-field';

export type WorkspaceChoice = { directory: string } | { create: true };

export function WorkspacePicker({ checkouts, selected, createSelected, allowCreate, context, busy, error, testPrefix, onConfirm, onClose, onManage }: {
  checkouts: ProjectCheckout[]; selected?: string; createSelected?: boolean; allowCreate?: boolean;
  context?: string; busy?: boolean; error?: string; testPrefix?: string; onConfirm: (choice: WorkspaceChoice) => void; onClose: () => void; onManage?: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState<WorkspaceChoice | undefined>(createSelected && allowCreate ? { create: true } : selected ? { directory: selected } : undefined);
  const needle = query.trim().toLocaleLowerCase();
  const rows = checkouts.filter((entry) => [entry.name, entry.branch, entry.directory].filter(Boolean).join(' ').toLocaleLowerCase().includes(needle));
  const valid = choice && ('create' in choice ? allowCreate : checkouts.some((entry) => entry.directory === choice.directory));
  return <OverlaySheet visible fullScreen title={t('project:worktrees.title')} onClose={onClose} testID="workspace-picker" scrollable={false}
    headerAction={onManage ? <Button variant="ghost" size="icon" accessibilityLabel={t('project:worktrees.manageTitle')} onPress={onManage}><Icon name="cog-outline" /></Button> : undefined}>
    {context ? <Text variant="description" className="text-muted-foreground">{context}</Text> : null}
    <TextField label={t('project:worktrees.title')} value={query} onChangeText={setQuery} />
    <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
      {allowCreate && !needle ? <ListRow testID={testPrefix ? `${testPrefix}-new-worktree` : undefined} title={t('project:worktrees.create')} accessibilityRole="radio"
        accessibilityState={{ checked: Boolean(choice && 'create' in choice) }} onPress={() => setChoice({ create: true })}
        left={({ color }) => <Icon name="plus" color={color} />}
        right={({ color }) => <Icon name={choice && 'create' in choice ? 'radiobox-marked' : 'radiobox-blank'} color={color} />} /> : null}
      {rows.map((entry) => {
        const checked = Boolean(choice && 'directory' in choice && choice.directory === entry.directory);
        return <View key={entry.directory} className="border-b border-border">
          <ListRow testID={testPrefix ? `${testPrefix}-checkout-${entry.directory}` : undefined} title={entry.isMain ? t('project:worktrees.local') : entry.name}
            description={[entry.branch, entry.directory].filter(Boolean).join(' · ')}
            accessibilityRole="radio" accessibilityState={{ checked }} onPress={() => setChoice({ directory: entry.directory })}
            left={({ color }) => <Icon name={entry.isMain ? 'home-outline' : 'source-branch'} color={color} />}
            right={({ color }) => <Icon name={checked ? 'radiobox-marked' : 'radiobox-blank'} color={color} />} />
        </View>;
      })}
      {!rows.length ? <Text className="text-muted-foreground">{t('project:worktrees.empty')}</Text> : null}
    </ScrollView>
    {error ? <Text accessibilityRole="alert" className="text-destructive">{error}</Text> : null}
    <Button disabled={!valid || busy} onPress={() => { if (choice && valid) onConfirm(choice); }}><Text>{t('common:actions.done')}</Text></Button>
  </OverlaySheet>;
}
