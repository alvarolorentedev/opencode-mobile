import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ListRow } from '@/shared/ui/list-row';
import { Spinner } from '@/shared/ui/spinner';
import { Switch } from '@/shared/ui/switch';
import { Text } from '@/shared/ui/text';
import { cn } from '@/shared/ui/cn';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { collectSessionMedia } from '@/features/chat/model/session-media';
import { SessionMediaSheet } from '@/features/chat/ui/session-media-sheet';
import { SessionArtifactsSheet, SessionImportAction, useChatBackgroundActions, useSessionExport } from '@/features/sessions/index';
import { PluginGuiLauncher } from '@/features/extensions/index';
import type { SessionUsage } from '@/shared/presentation/usage';
import { useChatWorkspaceLabel } from './chat-workspace-context';
import { SessionUsageScreen } from './session-usage-screen';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import type { FileDiff, Session } from '@/shared/protocol/opencode/types';

type Props = {
  visible: boolean;
  sessionIdentity: string;
  title: string;
  session?: Session;
  sessionId?: string;
  contextLimit?: number;
  contextTokens?: number;
  latestAssistantTurnUsage?: SessionUsage;
  usage?: SessionUsage;
  canExport: boolean;
  canUseArtifacts: boolean;
  canImport: boolean;
  canReviewChanges: boolean;
  diffCount: number;
  diffs: FileDiff[];
  diffAdditions: number;
  diffDeletions: number;
  onOpenChanges: () => void;
  messages: readonly SessionMessageRecord[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onClose: () => void;
};

// Actions for the open chat; library management stays in the chat picker.
export function ChatSessionSheet({ visible, sessionIdentity, title, session, sessionId, contextLimit, contextTokens, latestAssistantTurnUsage, usage, canExport, canUseArtifacts, canImport, canReviewChanges, diffCount, diffs, diffAdditions, diffDeletions, onOpenChanges, messages, hasOlder, loadingOlder, onLoadOlder, onClose }: Props) {
  const { t } = useTranslation();
  const background = useChatBackgroundActions();
  const { location } = useChatWorkspaceLabel();
  const mediaCount = useMemo(() => visible ? collectSessionMedia(messages).length : 0, [messages, visible]);
  const [plugins, setPlugins] = useState<readonly { id: string; label: string }[]>([]);
  const [pluginId, setPluginId] = useState<string>();
  const [usageVisible, setUsageVisible] = useState(false);
  const [mediaVisible, setMediaVisible] = useState(false);
  const [exportVisible, setExportVisible] = useState(false);
  const [artifactsVisible, setArtifactsVisible] = useState(false);
  const changesSummary = diffCount > 0
    ? diffs.length > 0
      ? t('chat:diff.filesChangedCompact', { files: diffCount, count: diffCount, additions: diffAdditions, deletions: diffDeletions })
      : t('chat:diff.filesChangedSimple', { files: diffCount, count: diffCount })
    : t('chat:diff.noChanges');
  const closePlugin = useCallback(() => setPluginId(undefined), []);
  function close() {
    setUsageVisible(false);
    setMediaVisible(false);
    setExportVisible(false);
    setArtifactsVisible(false);
    onClose();
  }
  return (
    <>
      <OverlaySheet visible={visible && !usageVisible && !mediaVisible && !exportVisible && !artifactsVisible && !pluginId} variant="actions" title={title} subtitle={location} testID="chat-session-sheet" fitContent scrollable onClose={close}>
        <View className={cn('gap-1')}>
          {background.running > 0 ? <>
            <SectionLabel>{t('chat:sessionActions.activeWork')}</SectionLabel>
            <ListRow testID="chat-background-work-menu" title={t('chat:background.title')}
              description={t('chat:background.runningCount', { count: background.running })}
              left={({ color }) => <Icon name="progress-clock" color={color} />}
              right={({ color }) => <Icon name="chevron-right" color={color} />}
              onPress={() => { close(); background.open(); }} />
          </> : null}
          {plugins.length ? <>
            <SectionLabel>{t('chat:sessionActions.plugins')}</SectionLabel>
            {plugins.map((plugin) => <ListRow key={plugin.id} testID={`chat-plugin-${plugin.id}`} title={plugin.label}
              left={({ color }) => <Icon name="puzzle-outline" color={color} />}
              right={({ color }) => <Icon name="chevron-right" color={color} />}
              onPress={() => { setPluginId(plugin.id); onClose(); }} />)}
          </> : null}
          <SectionLabel>{t('chat:sessionActions.outputs')}</SectionLabel>
          {sessionId && canReviewChanges ? (
            <ListRow
              testID="chat-session-files-changed"
              title={t('chat:cards.filesChanged')}
              left={(props) => <Icon {...props} name="file-document-outline" />}
              right={() => <ActionValue value={String(diffCount)} />}
              accessibilityLabel={`${t('chat:cards.reviewChanges')}. ${changesSummary}`}
              onPress={() => { close(); onOpenChanges(); }}
            />
          ) : null}
          <ListRow
            testID="chat-session-media"
            title={t('chat:sessionMedia.action')}
            left={(props) => <Icon {...props} name="image-multiple-outline" />}
            right={() => <ActionValue value={String(mediaCount)} />}
            onPress={() => setMediaVisible(true)}
          />
          {canUseArtifacts && sessionId ? (
            <ListRow
              testID="chat-session-artifacts"
              title={t('chat:artifacts.action')}
              left={(props) => <Icon {...props} name="package-variant-closed" />}
              right={(props) => <Icon {...props} name="chevron-right" />}
              onPress={() => setArtifactsVisible(true)}
            />
          ) : null}
          {usage ? <>
            <SectionLabel>{t('chat:sessionActions.details')}</SectionLabel>
            <ListRow testID="chat-session-usage" title={t('chat:header.sessionUsage')}
              left={(props) => <Icon {...props} name="chart-donut" />}
              right={(props) => <Icon {...props} name="chevron-right" />}
              onPress={() => setUsageVisible(true)} />
          </> : null}
          <SectionLabel>{t('chat:sessionActions.management')}</SectionLabel>
          {canExport && sessionId ? (
            <ListRow
              testID="chat-session-export"
              title={t('chat:sessionExport.action')}
              left={(props) => <Icon {...props} name="tray-arrow-up" />}
              right={(props) => <Icon {...props} name="chevron-right" />}
              onPress={() => setExportVisible(true)}
            />
          ) : null}
          {visible && canImport ? <SessionImportAction visible onCloseMenu={close} /> : null}
        </View>
      </OverlaySheet>
      {visible && usageVisible && usage ? (
        <SessionUsageScreen usage={usage} latestAssistantTurnUsage={latestAssistantTurnUsage}
          contextLimit={contextLimit} contextTokens={contextTokens} onClose={() => setUsageVisible(false)} />
      ) : null}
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
      <PluginGuiLauncher session={session} pluginId={pluginId} onClose={closePlugin} onPluginsChange={setPlugins} />
    </>
  );
}

function SectionLabel({ children }: { children: string }) {
  return <Text variant="label" className="text-muted-foreground px-3 pt-3 pb-1">{children}</Text>;
}

function ActionValue({ value }: { value: string }) {
  return <View className="flex-row items-center gap-2">
    <Text variant="description" className="text-muted-foreground">{value}</Text>
    <Icon name="chevron-right" />
  </View>;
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
