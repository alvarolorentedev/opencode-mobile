import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Spinner } from '@/shared/ui/spinner';
import { Switch } from '@/shared/ui/switch';
import { Text } from '@/shared/ui/text';
import { cn } from '@/shared/ui/cn';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { SessionMediaSheet } from '@/features/chat/ui/session-media-sheet';
import { SessionArtifactsSheet, useSessionExport } from '@/features/sessions/index';
import type { SessionMessageRecord } from '@/shared/presentation/format';

type Props = {
  visible: boolean;
  sessionIdentity: string;
  title: string;
  sessionId?: string;
  canExport: boolean;
  canUseArtifacts: boolean;
  messages: readonly SessionMessageRecord[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onClose: () => void;
};

// The open chat's own actions. Library-level actions (move, notifications) stay
// in the session library; these need the transcript already in memory.
export function ChatSessionSheet({ visible, sessionIdentity, title, sessionId, canExport, canUseArtifacts, messages, hasOlder, loadingOlder, onLoadOlder, onClose }: Props) {
  const { t } = useTranslation();
  const [mediaVisible, setMediaVisible] = useState(false);
  const [exportVisible, setExportVisible] = useState(false);
  const [artifactsVisible, setArtifactsVisible] = useState(false);
  function close() {
    setMediaVisible(false);
    setExportVisible(false);
    setArtifactsVisible(false);
    onClose();
  }
  return (
    <>
      <OverlaySheet visible={visible} title={title} testID="chat-session-sheet" fitContent scrollable={false} onClose={close}>
        <View className={cn('gap-2')}>
          <ListRow
            testID="chat-session-media"
            title={t('chat:sessionMedia.action')}
            description={t('chat:sessionMedia.actionHint')}
            left={(props) => <Icon {...props} name="image-multiple-outline" />}
            onPress={() => setMediaVisible(true)}
          />
          {canUseArtifacts && sessionId ? (
            <ListRow
              testID="chat-session-artifacts"
              title={t('chat:artifacts.action')}
              description={t('chat:artifacts.actionHint')}
              left={(props) => <Icon {...props} name="package-variant-closed" />}
              onPress={() => setArtifactsVisible(true)}
            />
          ) : null}
          {canExport && sessionId ? (
            <ListRow
              testID="chat-session-export"
              title={t('chat:sessionExport.action')}
              description={t('chat:sessionExport.actionHint')}
              left={(props) => <Icon {...props} name="tray-arrow-down" />}
              onPress={() => setExportVisible(true)}
            />
          ) : null}
        </View>
      </OverlaySheet>
      {visible && mediaVisible ? (
        <SessionMediaSheet
          key={`media:${sessionIdentity}`}
          visible
          title={t('chat:sessionMedia.title')}
          messages={messages}
          hasOlder={hasOlder}
          loadingOlder={loadingOlder}
          onLoadOlder={onLoadOlder}
          onClose={() => setMediaVisible(false)}
        />
      ) : null}
      {visible && exportVisible && sessionId ? (
        <ExportSessionSheet
          key={`export:${sessionIdentity}`}
          title={title}
          sessionId={sessionId}
          onClose={() => setExportVisible(false)}
        />
      ) : null}
      {visible && artifactsVisible && sessionId ? (
        <SessionArtifactsSheet
          key={`artifacts:${sessionIdentity}`}
          visible
          sessionId={sessionId}
          onClose={() => setArtifactsVisible(false)}
        />
      ) : null}
    </>
  );
}

function ExportSessionSheet({ title, sessionId, onClose }: { title: string; sessionId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [sanitize, setSanitize] = useState(true);
  const [confirmingFull, setConfirmingFull] = useState(false);
  const { error, exporting, exportSession } = useSessionExport();
  const message = error === 'unavailable'
    ? t('chat:sessionExport.unavailable')
    : error === 'failed' ? t('chat:sessionExport.failed') : undefined;
  const run = (redacted: boolean) => {
    void exportSession(sessionId, title, redacted).then((saved) => { if (saved) onClose(); });
  };
  return (
    <>
    <OverlaySheet visible title={t('chat:sessionExport.title')} testID="session-export-sheet" fitContent scrollable={false} onClose={onClose}>
      <View className={cn('gap-3')}>
        <Text className={cn('text-muted-foreground')} variant="description">{t('chat:sessionExport.hint')}</Text>
        <View className={cn('flex-row items-center gap-2')}>
          <Text className={cn('text-foreground flex-1')} variant="description">{t('chat:sessionExport.redacted')}</Text>
          <Switch accessibilityLabel={t('chat:sessionExport.redacted')} checked={sanitize} onCheckedChange={setSanitize} testID="session-export-redacted" />
        </View>
        <Text className={cn('text-muted-foreground')} variant="label">{sanitize ? t('chat:sessionExport.redactedHint') : t('chat:sessionExport.fullHint')}</Text>
        {!sanitize ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{t('chat:sessionExport.warning')}</Text> : null}
        {message ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{message}</Text> : null}
        <Button disabled={exporting} testID="session-export-run" variant="default" onPress={() => {
          if (sanitize) run(true);
          else setConfirmingFull(true);
        }}>
          {exporting ? <Spinner size="small" /> : null}
          <Text>{t('chat:sessionExport.export')}</Text>
        </Button>
      </View>
    </OverlaySheet>
    <OverlaySheet visible={confirmingFull} title={t('chat:sessionExport.confirmFullTitle')} testID="session-export-unredacted-confirm" fitContent scrollable={false} onClose={() => setConfirmingFull(false)}>
      <View className={cn('gap-3')}>
        <Text accessibilityRole="alert" className={cn('text-destructive')} variant="description">{t('chat:sessionExport.warning')}</Text>
        <Text className={cn('text-muted-foreground')} variant="label">{t('chat:sessionExport.redactedHint')}</Text>
        <View className={cn('flex-row justify-end gap-2')}>
          <Button disabled={exporting} onPress={() => setConfirmingFull(false)} variant="ghost"><Text>{t('common:actions.cancel')}</Text></Button>
          <Button disabled={exporting} testID="session-export-confirm-full" variant="default" onPress={() => run(false)}>
            {exporting ? <Spinner size="small" /> : null}
            <Text>{t('chat:sessionExport.confirmFullAction')}</Text>
          </Button>
        </View>
      </View>
    </OverlaySheet>
    </>
  );
}
