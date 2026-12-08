import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { cn } from '@/shared/ui/cn';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { useCurrentSession } from '../context';
import { useSessionImport, type SessionImportFailure } from '../state/use-session-import';
import { useWorkspaceLibrary } from '../state/use-workspace-library';

export function SessionImportAction({ visible, onCloseMenu }: { visible: boolean; onCloseMenu: () => void }) {
  const { t } = useTranslation();
  const sessionImport = useSessionImport();
  const library = useWorkspaceLibrary(visible);
  const { openSession } = useCurrentSession();
  const importError = sessionImport.error ? importFailureMessage(sessionImport.error, t) : undefined;

  if (!sessionImport.supported) return null;

  return <>
    <ListRow
      testID="chat-session-import"
      title={t('chat:sessionImport.action')}
      left={(props) => <Icon {...props} name="tray-arrow-down" />}
      right={(props) => sessionImport.busy ? <Spinner size="small" color={props.color} /> : <Icon {...props} name="chevron-right" />}
      disabled={sessionImport.busy}
      accessibilityState={{ busy: sessionImport.busy }}
      onPress={() => { void sessionImport.chooseFile(); }}
    />
    {importError ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{importError}</Text> : null}
    {sessionImport.notice ? <Text accessibilityRole="status" className={cn('text-muted-foreground')} variant="label">{t('chat:sessionImport.importedElsewhere')}</Text> : null}
    {visible && sessionImport.candidate ? (
      <OverlaySheet
        visible
        fitContent
        scrollable={false}
        testID="session-import-confirm"
        title={t('chat:sessionImport.confirmTitle')}
        onClose={sessionImport.cancel}>
        <View className={cn('gap-3')}>
          <Text className={cn('text-foreground')} variant="title">{sessionImport.candidate.transfer.title}</Text>
          <Text className={cn('text-muted-foreground')} variant="label">{sessionImport.candidate.transfer.sessionId}</Text>
          <Text className={cn('text-muted-foreground')} variant="label">{t('chat:sessionImport.destination', { path: sessionImport.candidate.directory })}</Text>
          <Text className={cn('text-muted-foreground')} variant="description">{t('chat:sessionImport.hint')}</Text>
          {importError ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{importError}</Text> : null}
          <View className={cn('flex-row justify-end gap-2')}>
            <Button disabled={sessionImport.busy} onPress={sessionImport.cancel} variant="ghost"><Text>{t('common:actions.cancel')}</Text></Button>
            <Button disabled={sessionImport.busy} testID="session-import-run" variant="default" onPress={() => {
              void sessionImport.confirm().then(async (sessionId) => {
                if (!sessionId) return;
                await library.refresh().catch(() => undefined);
                if (!sessionImport.canOpenImportedSession(sessionId)) {
                  sessionImport.reportDestinationChanged();
                  return;
                }
                onCloseMenu();
                await openSession(sessionId).catch(() => undefined);
              });
            }}>
              {sessionImport.busy ? <Spinner size="small" /> : null}
              <Text>{t('chat:sessionImport.import')}</Text>
            </Button>
          </View>
        </View>
      </OverlaySheet>
    ) : null}
  </>;
}

function importFailureMessage(reason: SessionImportFailure, t: ReturnType<typeof useTranslation>['t']) {
  if (reason === 'cancelled') return undefined;
  const key = reason === 'tooLarge' || reason === 'unreadable' || reason === 'subagent' || reason === 'destination'
    || reason === 'exists' || reason === 'missingParent' || reason === 'auth' || reason === 'unsupported'
    || reason === 'uncertain' || reason === 'failed'
    ? reason
    : 'invalid';
  return t(`chat:sessionImport.errors.${key}`);
}
