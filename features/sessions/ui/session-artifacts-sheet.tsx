import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { Spinner } from '@/shared/ui/spinner';
import { Text } from '@/shared/ui/text';
import { cn } from '@/shared/ui/cn';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import type { ArtifactInfo } from '@opencode/client';

import { artifactEntryKind, artifactProviderLabel, externalArtifactUrl } from '@/features/sessions/model/artifact-open';
import { useArtifactContent, useSessionArtifacts } from '@/features/sessions/state/use-session-artifacts';
import { formatRelativeTime } from '@/shared/presentation/format';
import { usePalette } from '@/shared/ui/theme/use-palette';

// These bound what is rendered after `get` has already buffered and decoded
// every file. They are display limits, not transport-memory limits.
const MAX_INSPECT_FILES = 200;
const MAX_FILE_CHARACTERS = 200_000;

type Props = { visible: boolean; sessionId: string; onClose: () => void };

export function SessionArtifactsSheet({ visible, sessionId, onClose }: Props) {
  const { t } = useTranslation();
  const palette = usePalette();
  const { artifacts, loading, failure } = useSessionArtifacts(visible, sessionId);
  const [inspecting, setInspecting] = useState<ArtifactInfo>();

  return (
    <>
      <OverlaySheet visible={visible} title={t('chat:artifacts.title')} testID="session-artifacts-sheet" scrollable={false} onClose={onClose}>
        <View className={cn('flex-1 gap-2')}>
          {loading ? <Spinner /> : null}
          {failure ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="description">{artifactFailureText(failure, t)}</Text> : null}
          {!loading && !failure && !artifacts.length ? (
            <Text className={cn('text-muted-foreground')} variant="description">{t('chat:artifacts.empty')}</Text>
          ) : null}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
            {artifacts.map((artifact) => (
              <Pressable
                key={artifact.id}
                accessibilityRole="button"
                className={cn('rounded-[14px] border px-3 py-2.5 gap-1')}
                style={{ borderColor: palette.border }}
                testID="session-artifact-row"
                onPress={() => setInspecting(artifact)}
              >
                <Text className={cn('text-foreground')} numberOfLines={1} variant="title">{artifact.title}</Text>
                <Text className={cn('text-muted-foreground')} numberOfLines={1} variant="label">
                  {artifactProviderLabel(artifact.provider, t('chat:artifacts.localProvider'))}
                  {' · '}
                  {artifactEntryKind(artifact.entry)}
                  {' · '}
                  {formatRelativeTime(artifact.time.updated)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <Text className={cn('text-muted-foreground')} variant="label">{t('chat:artifacts.hint')}</Text>
        </View>
      </OverlaySheet>
      {visible && inspecting ? (
        <ArtifactInspectionSheet
          artifact={inspecting}
          onClose={() => setInspecting(undefined)}
        />
      ) : null}
    </>
  );
}

function ArtifactInspectionSheet({ artifact, onClose }: { artifact: ArtifactInfo; onClose: () => void }) {
  const { t } = useTranslation();
  const { content, loading, failed } = useArtifactContent(artifact);
  const [selected, setSelected] = useState<string>();
  const [linkFailed, setLinkFailed] = useState(false);
  const [pendingExternal, setPendingExternal] = useState<string>();
  const external = externalArtifactUrl(artifact.url);
  const entryKind = artifactEntryKind(artifact.entry);

  const files = useMemo(() => Object.keys(content?.files ?? {}).sort().slice(0, MAX_INSPECT_FILES), [content]);
  const selectedPath = selected && content?.files[selected] !== undefined ? selected : undefined;
  const selectedText = selectedPath ? content?.files[selectedPath] ?? '' : '';
  const binary = selectedText.includes('\uFFFD');
  const oversized = selectedText.length > MAX_FILE_CHARACTERS;

  return (
    <>
    <OverlaySheet visible title={artifact.title} testID="session-artifact-inspection" scrollable onClose={onClose}>
      <View className={cn('gap-3')}>
        <Text className={cn('text-muted-foreground')} variant="label">{artifact.entry}</Text>
        <Text className={cn('text-muted-foreground')} variant="description">{t('chat:artifacts.readOnlyHint')}</Text>
        {entryKind === 'html' ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{t('chat:artifacts.htmlDeferred')}</Text> : null}
        {external ? (
          <Button
            testID="session-artifact-open-external"
            variant="ghost"
            onPress={() => setPendingExternal(external)}
          >
            <Icon name="open-in-new" size={20} />
            <Text>{t('chat:artifacts.openExternal')}</Text>
          </Button>
        ) : null}
        {linkFailed ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="label">{t('chat:artifacts.openFailed')}</Text> : null}
        {failed ? <Text accessibilityRole="alert" className={cn('text-destructive')} variant="description">{t('chat:artifacts.readFailed')}</Text> : null}
        {loading ? <Spinner /> : null}
        {content ? (
          <>
            <Text className={cn('text-muted-foreground')} variant="label">{t('chat:artifacts.files', { files: Object.keys(content.files).length })}</Text>
            {files.map((path) => (
              <Pressable key={path} accessibilityRole="button" testID="session-artifact-file" onPress={() => setSelected(path)}>
                <Text className={cn(path === selectedPath ? 'text-foreground' : 'text-muted-foreground')} numberOfLines={1} variant="label">
                  {path === artifact.entry ? `★ ${path}` : path}
                </Text>
              </Pressable>
            ))}
            {selectedPath ? (
              binary
                ? <Text className={cn('text-muted-foreground')} variant="label">{t('chat:artifacts.binary')}</Text>
                : oversized
                  ? <Text className={cn('text-muted-foreground')} variant="label">{t('chat:artifacts.tooLarge')}</Text>
                  : <Text selectable testID="session-artifact-text" className={cn('text-foreground')} variant="label">{selectedText}</Text>
            ) : (
              <Text className={cn('text-muted-foreground')} variant="label">{t('chat:artifacts.selectFile')}</Text>
            )}
          </>
        ) : null}
      </View>
    </OverlaySheet>
    <OverlaySheet visible={Boolean(pendingExternal)} title={t('chat:artifacts.openExternalWarningTitle')} testID="session-artifact-external-confirm" fitContent scrollable={false} onClose={() => setPendingExternal(undefined)}>
      <View className={cn('gap-3')}>
        <Text className={cn('text-muted-foreground')} numberOfLines={2} variant="label">{pendingExternal}</Text>
        <Text accessibilityRole="alert" className={cn('text-destructive')} variant="description">{t('chat:artifacts.openExternalWarning')}</Text>
        <View className={cn('flex-row justify-end gap-2')}>
          <Button onPress={() => setPendingExternal(undefined)} variant="ghost"><Text>{t('common:actions.cancel')}</Text></Button>
          <Button
            testID="session-artifact-open-external-confirm"
            variant="default"
            onPress={() => {
              const url = pendingExternal;
              setPendingExternal(undefined);
              if (url) void Linking.openURL(url).catch(() => setLinkFailed(true));
            }}
          >
            <Text>{t('chat:artifacts.openExternalConfirm')}</Text>
          </Button>
        </View>
      </View>
    </OverlaySheet>
    </>
  );
}

function artifactFailureText(status: string, t: ReturnType<typeof useTranslation>['t']) {
  if (status === 'disabled') return t('chat:artifacts.disabled');
  if (status === 'unsupported' || status === 'unavailable') return t('chat:artifacts.unsupported');
  if (status === 'auth') return t('chat:artifacts.auth');
  if (status === 'forbidden') return t('chat:artifacts.forbidden');
  if (status === 'missing') return t('chat:artifacts.missing');
  return t('chat:artifacts.failed');
}
