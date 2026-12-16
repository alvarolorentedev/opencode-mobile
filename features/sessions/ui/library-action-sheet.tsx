import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import type { LibrarySession } from '@/features/sessions/model/workspace-library';
import type { SessionNotificationPolicy } from '@/shared/preferences/session-notification-policy';
import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { ModalSurface } from '@/shared/ui/portal';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { TextField } from '@/shared/ui/text-field';
import { usePalette } from '@/shared/ui/theme/use-palette';

export type LibraryAction = 'actions' | 'rename' | 'notifications' | 'move' | 'delete';
export type ManageAction = 'rename' | 'delete' | 'favorite' | 'archive' | 'restore' | 'notification';

export function LibraryActionSheet({ row, mode, canArchive, canMove, parent, policy, busy, error, onMode, onManage, onOpenParent }: {
  row: LibrarySession; mode: LibraryAction; canArchive: boolean; canMove: boolean; parent?: LibrarySession;
  policy: SessionNotificationPolicy; busy: boolean; error?: string;
  onMode: (mode?: LibraryAction) => void;
  onManage: (action: ManageAction, title?: string, policy?: SessionNotificationPolicy) => void;
  onOpenParent: (parent: LibrarySession) => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const label = row.session.title || t('chat:library.untitledChat');
  const [title, setTitle] = useState(label);
  const close = () => { if (!busy) onMode(undefined); };
  const action = (name: string, icon: string, onPress: () => void, disabled = false, destructive = false) =>
    <ListRow key={name} title={<Text style={destructive ? { color: palette.danger } : undefined}>{name}</Text>}
      left={({ color }) => <Icon name={icon} color={destructive ? palette.danger : color} />}
      disabled={busy || disabled} onPress={onPress} />;
  if (mode === 'delete') return <DeleteConversationDialog visible title={label} busy={busy} error={error}
    onClose={close} onConfirm={() => onManage('delete')} />;
  if (mode === 'move') return null;
  return <OverlaySheet variant="actions" fitContent visible title={mode === 'rename' ? t('chat:library.rename')
    : mode === 'notifications' ? t('chat:sessionMore.notifications') : label}
    subtitle={mode === 'actions' ? row.serverName + ' · ' + row.projectPath.split('/').filter(Boolean).pop() : undefined}
    testID="chat-library-actions" onClose={close}>
    {mode === 'actions' ? <>
      {row.archived ? action(t('chat:library.restore'), 'archive-arrow-up-outline', () => onManage('restore')) : <>
        {row.session.parentID && parent ? action(t('chat:library.openParent'), 'arrow-up-left', () => onOpenParent(parent)) : null}
        {action(t('chat:library.rename'), 'pencil-outline', () => onMode('rename'))}
        {action(t(row.favorite ? 'chat:library.unfavorite' : 'chat:library.favorite'), row.favorite ? 'star-off-outline' : 'star-outline', () => onManage('favorite', row.session.title))}
        {!row.session.parentID ? action(t('chat:sessionMore.notifications'), 'bell-outline', () => onMode('notifications')) : null}
        {!row.session.parentID && canMove ? action(t('chat:sessionMove.action'), 'folder-move-outline', () => onMode('move')) : null}
        {!row.session.parentID && canArchive ? action(t('chat:library.archive'), 'archive-outline', () => onManage('archive')) : null}
      </>}
      {action(t('common:actions.delete'), 'delete-outline', () => onMode('delete'), false, true)}
    </> : mode === 'rename' ? <View className="gap-3 px-3">
      <TextField autoFocus testID="chat-library-title-input" label={t('chat:library.rename')} value={title} onChangeText={setTitle}
        onSubmitEditing={() => { if (title.trim() && !busy) onManage('rename', title.trim()); }} />
      <Button disabled={!title.trim() || busy} onPress={() => onManage('rename', title.trim())}>{busy ? <Spinner size="small" /> : null}<Text>{t('common:actions.save')}</Text></Button>
    </View> : <>
      {(['default', 'all', 'attention', 'muted'] as const).map((option) => <ListRow key={option}
        title={t(`chat:sessionMore.policies.${option}.title`)} description={t(`chat:sessionMore.policies.${option}.description`)}
        accessibilityRole="radio" accessibilityState={{ checked: policy === option }}
        right={({ color }) => policy === option ? <Icon name="check" color={color} /> : null}
        disabled={busy} onPress={() => onManage('notification', undefined, option)} />)}
    </>}
    {error ? <Text accessibilityRole="alert" className="text-destructive">{error}</Text> : null}
  </OverlaySheet>;
}

function DeleteConversationDialog({ visible, title, busy, error, onClose, onConfirm }: {
  visible: boolean; title: string; busy: boolean; error?: string; onClose: () => void; onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  return <ModalSurface visible={visible} transparent animationType="fade" onRequestClose={onClose} accessibilityLabel={t('chat:library.deleteConfirmTitle')}>
    <View style={[styles.backdrop, { backgroundColor: palette.backdrop }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common:actions.cancel')} />
      <View accessibilityViewIsModal testID="chat-library-delete-dialog" style={[styles.dialog, { backgroundColor: palette.surface }]}>
        <Text variant="heading">{t('chat:library.deleteConfirmTitle')}</Text>
        <Text>{t('chat:library.deleteConfirm', { title })}</Text>
        {error ? <Text accessibilityRole="alert" className="text-destructive">{error}</Text> : null}
        <View className="flex-row justify-end gap-2">
          <Button variant="ghost" disabled={busy} onPress={onClose}><Text>{t('common:actions.cancel')}</Text></Button>
          <Button variant="destructive" disabled={busy} onPress={onConfirm}>{busy ? <Spinner size="small" /> : null}<Text>{t('common:actions.delete')}</Text></Button>
        </View>
      </View>
    </View>
  </ModalSurface>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: '100%', maxWidth: 420, borderRadius: 24, padding: 20, gap: 12 },
});
