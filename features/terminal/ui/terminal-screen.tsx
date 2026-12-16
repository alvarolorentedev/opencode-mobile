import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { cn } from '@/shared/ui/cn';
import { Text } from '@/shared/ui/text';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { APP_HEADER_TITLE_STYLE, ScreenHeader } from '@/shared/ui/screen-header';
import { Spinner } from '@/shared/ui/spinner';
import { Feedback } from '@/shared/ui/feedback';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter, useIsFocused } from 'expo-router';
import { RetainedTerminals } from '@/features/terminal/ui/retained-terminals';
import { NewTerminalSheet } from '@/features/terminal/ui/new-terminal-sheet';
import { useWorkspaceTerminals } from '@/features/terminal/state/use-workspace-terminals';
import { useResolvedWorkspaceTarget, useWorkspaces } from '@/runtime/workspace';
import type { WorkspaceTarget } from '@/shared/contracts/workspace';
import { SwipeRow } from '@/shared/ui/swipe-row';
import { useUpdateBlocker } from '@/features/updates/context';
import { usePalette } from '@/shared/ui/theme/use-palette';
import { useConnection } from '@/features/connections/context';
import { useProjects } from '@/features/projects/context';
import { useTerminal } from '@/features/terminal/context';

export default function TerminalScreen() {
  const { terminalTarget, focus } = useWorkspaces();
  const target = useResolvedWorkspaceTarget(terminalTarget ?? focus);
  return target ? <TerminalContent target={target} />
    : <View className="flex-1 items-center justify-center"><ActivityIndicator /></View>;
}

function TerminalContent({ target }: { target: WorkspaceTarget }) {
  const { t } = useTranslation();
  const router = useRouter();
  const palette = usePalette();
  const visible = useIsFocused();
  const { activeProject } = useProjects(target);
  const registry = useWorkspaces();
  const { create, terminals: terminalEntries } = useWorkspaceTerminals();
  const multipleServers = registry.connections.length > 1;
  const [creating, setCreating] = useState(false);
  const { connection } = useConnection(target);
  const {
    activeTerminalId,
    openTerminal,
    refreshTerminals,
    terminalConnection,
    terminalRuntime,
    terminals,
  } = useTerminal(target);
  const [busyId, setBusyId] = useState<string>();
  const [openingKey, setOpeningKey] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [terminalPickerVisible, setTerminalPickerVisible] = useState(false);
  const [error, setError] = useState<string>();
  useUpdateBlocker(isCreating || Boolean(busyId) || Boolean(openingKey));

  useEffect(() => {
    if (visible && connection.status === 'connected' && activeProject) {
      void refreshTerminals().catch((reason) => setError(message(reason, t('terminal:errors.load'))));
    }
  }, [activeProject, connection.status, refreshTerminals, t, visible]);

  async function handleCreate(target: WorkspaceTarget) {
    setIsCreating(true);
    try {
      await create(target);
    } catch (reason) {
      setError(message(reason, t('terminal:errors.create')));
      throw reason;
    } finally {
      setIsCreating(false);
    }
  }

  async function handleOpen(id: string) {
    setBusyId(id);
    try {
      await openTerminal(id);
    } catch (reason) {
      setError(message(reason, t('terminal:errors.open')));
    } finally {
      setBusyId(undefined);
    }
  }

  const terminalGroups = new Map<string, typeof terminalEntries>();
  for (const entry of terminalEntries) {
    const key = JSON.stringify([entry.connectionId, entry.projectPath]);
    const group = terminalGroups.get(key) ?? [];
    group.push(entry);
    terminalGroups.set(key, group);
  }
  const serverName = registry.connections.find((entry) => entry.id === (registry.terminalTarget ?? registry.focus)?.connectionId)?.name;
  const activeTerminal = terminals.find((terminal) => terminal.id === activeTerminalId);

  return <>
    <>
      <KeyboardAvoidingView
        className={cn(stylesClasses.screen, "bg-background")}
        behavior="padding">
        <ScreenHeader style={[styles.header, { backgroundColor: palette.surface }]}><Button variant="ghost" size="icon" accessibilityLabel={t('common:actions.back')} onPress={() => {
      if (router.canGoBack()) router.back();
      else router.replace('/(tabs)/more');
    }}><Icon name="arrow-left" size={24} /></Button><View className={cn(stylesClasses.headerMain)}>
            <Pressable
              testID="terminal-selector"
              accessibilityRole="button"
              accessibilityLabel={t('terminal:console.selectTerminal')}
              onPress={() => {
                setTerminalPickerVisible(true);
                if (connection.status === 'connected') void refreshTerminals().catch((reason) => setError(message(reason, t('terminal:errors.refresh'))));
              }}
              style={({ pressed }) => [styles.headerSelector, pressed && styles.headerSelectorPressed]}>
              <View className={cn(stylesClasses.headerCopy)}>
                <Text maxFontSizeMultiplier={1.5} numberOfLines={1} className={cn("text-foreground")} style={APP_HEADER_TITLE_STYLE} variant="title">{activeTerminal?.title || activeTerminal?.command || t('terminal:console.selectTerminal')}</Text>
                <Text numberOfLines={1} className={cn("text-muted-foreground")} variant="label">{multipleServers ? `${registry.connections.find((entry) => entry.id === (registry.terminalTarget ?? registry.focus)?.connectionId)?.name} / ` : ''}{activeProject?.path ?? '—'}{' '}|  {t(`terminal:status.${terminalConnection}`)}</Text>
              </View>
              <MaterialCommunityIcons name="chevron-down" size={20} color={palette.muted} />
            </Pressable>
          </View><View className={cn(stylesClasses.headerActions)}>
            <Button testID="terminal-create-button" accessibilityLabel={t('terminal:console.create')} disabled={isCreating || Boolean(busyId)} onPress={() => setCreating(true)} variant="ghost" size="icon"><Icon name={"plus"} size={24} /></Button>
          </View></ScreenHeader>

        <View className={cn(stylesClasses.output)}>
          <RetainedTerminals target={target} connected={connection.status === 'connected'} visible={visible} palette={palette} dismissKeyboard={terminalPickerVisible || creating} onCopied={() => setCopied(true)} onError={setError} />
        {connection.status !== 'connected' || !activeProject ? (
          <View className={cn(stylesClasses.emptyScreen)}>
            <View className={cn(stylesClasses.emptyPanel, "bg-surface")}><Text  variant="display">{connection.status !== 'connected' ? t('terminal:screen.connectTitle') : t('terminal:screen.chooseProject')}</Text><Text>{connection.status !== 'connected' ? connection.message : t('terminal:screen.selectProject')}</Text><Button onPress={() => {
                const target = registry.terminalTarget ?? registry.focus;
                const action = connection.status !== 'connected' && target ? registry.retry(target.connectionId) : Promise.resolve(router.push('/(tabs)/projects'));
                void action.catch((reason) => setError(message(reason, t('terminal:errors.connect'))));
              }} variant="default">{connection.status === 'connecting' ? <Spinner size="small" /> : null}<Text>{connection.status !== 'connected' ? t('common:actions.reconnect') : t('terminal:screen.openProjects')}</Text></Button></View>
          </View>
        ) : terminalRuntime.instances.length > 0 ? (
          <View pointerEvents="box-none" className={cn(stylesClasses.output)}>
            {terminalRuntime.instances.find((entry) => entry.id === activeTerminalId)?.error ? <View className={cn(stylesClasses.connectionError)}>
              <Text accessibilityRole="alert" className={cn("text-foreground")}>{terminalRuntime.instances.find((entry) => entry.id === activeTerminalId)?.error}</Text>
              <Button disabled={terminalConnection === 'exited'} onPress={() => { if (activeTerminalId) void handleOpen(activeTerminalId); }} variant="ghost"><Text>{t('common:actions.reconnect')}</Text></Button>
            </View> : null}
          </View>
        ) : (
          <ScrollView className={cn(stylesClasses.output)} contentContainerStyle={styles.outputContent}>
            <View className="gap-3 px-2">
              <Text variant="title">{t('terminal:screen.title')}</Text>
              {activeProject ? <Text className="text-muted-foreground">{activeProject.label}</Text> : null}
              <Button disabled={isCreating || Boolean(busyId)} onPress={() => setCreating(true)}>
                {isCreating ? <Spinner size="small" /> : null}<Icon name="plus" size={20} /><Text>{t('terminal:console.new')}</Text>
              </Button>
            </View>
          </ScrollView>
        )}
        </View>
      </KeyboardAvoidingView>
      {creating ? <NewTerminalSheet target={registry.terminalTarget ?? (registry.focus && { ...registry.focus, projectPath: activeProject?.path ?? '' })} onClose={() => setCreating(false)} onCreate={handleCreate} /> : null}
      <OverlaySheet visible={terminalPickerVisible} fullScreen scrollable={false} testID="terminal-picker" title={t('terminal:sessions.title')} onClose={() => setTerminalPickerVisible(false)}>
        <ScrollView className={cn("flex-1")} contentContainerStyle={styles.pickerContent}>
        {terminalEntries.length === 0 ? <Text className={cn("text-muted-foreground")}>{t('terminal:sessions.empty')}</Text> : null}
        {[...terminalGroups.entries()].map(([groupKey, entries]) => <View key={groupKey} className="gap-1">
          <Text variant="label" className="text-muted-foreground px-2 pt-2">{entries[0].serverName} · {entries[0].projectPath}</Text>
          {entries.map(({ key, connectionId, projectPath, serverName, terminal, actions }) => {
          const title = `${terminal.title || terminal.command}, ${terminal.id.slice(0, 8)}${multipleServers ? `, ${serverName}, ${projectPath}` : ''}`;
          const entryKey = `${key}:${terminal.id}`;
          const inFlight = openingKey === entryKey;
          const active = terminal.id === activeTerminalId && connectionId === (registry.terminalTarget ?? registry.focus)?.connectionId
            && projectPath === activeProject?.path;
          const disabled = Boolean(openingKey) || Boolean(busyId);
          const open = async () => {
            setOpeningKey(entryKey);
            try {
              await registry.selectTerminalTarget({ connectionId, projectPath });
              await actions.openTerminal(terminal.id);
              setTerminalPickerVisible(false);
            } catch (reason) {
              setError(message(reason, t('terminal:errors.open')));
            } finally {
              setOpeningKey(undefined);
            }
          };
          return <SwipeRow key={entryKey} title={title} actions={[{ label: t('common:actions.close'), icon: 'close', onPress: () => void actions.closeTerminal(terminal.id).catch((reason) => setError(String(reason))) }]}>
            <Pressable accessibilityRole="button" accessibilityState={{ selected: active, busy: inFlight, disabled }}
              accessibilityLabel={`${t('terminal:sessions.openLabel', { terminal: title })}${active ? `, ${t('common:labels.active')}` : ''}`}
              disabled={disabled} onPress={() => void open()} className={cn(stylesClasses.terminalOption)} style={[{ backgroundColor: active ? palette.surfaceAlt : 'transparent', opacity: disabled && !inFlight ? 0.6 : 1 }]}>
              {inFlight ? <Spinner size={20} color={palette.tint} /> : <MaterialCommunityIcons name={active ? 'check-circle' : 'console'} size={20} color={active ? palette.text : palette.muted} />}
              <View className={cn(stylesClasses.terminalOptionText)}>
                <View className={cn(stylesClasses.terminalTitleLine)}>
                  <Text numberOfLines={1} className={cn(stylesClasses.terminalOptionText)}>{terminal.title || terminal.command}</Text>
                  {multipleServers ? <Text testID="terminal-server-chip" numberOfLines={1} className={cn(stylesClasses.serverChip, "text-muted-foreground border-border")}>{serverName}</Text> : null}
                </View>
                <Text numberOfLines={1} variant="label">{projectPath}</Text>
              </View>
            </Pressable>
          </SwipeRow>;
          })}
        </View>)}
        </ScrollView>
        <Button testID="terminal-picker-create-button" accessibilityLabel={t('terminal:console.create')} disabled={isCreating || Boolean(busyId) || Boolean(openingKey)} onPress={() => { setTerminalPickerVisible(false); setCreating(true); }} variant="ghost"><Icon name={"plus"} size={20} /><Text>{t('terminal:console.new')}</Text></Button>
      </OverlaySheet>
      <Feedback duration={1600} open={copied} onOpenChange={() => (() => setCopied(false))()}>{t('terminal:console.copied')}</Feedback>
      <Feedback  open={Boolean(error)} onOpenChange={() => (() => setError(undefined))()}>{error}</Feedback>
    </>
  </>;
}

function message(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback;
}

const styles = StyleSheet.create({
  header: { elevation: 0 },
  headerSelector: { alignItems: 'center', alignSelf: 'stretch', borderRadius: 14, flexDirection: 'row', gap: 8, justifyContent: 'center', marginRight: 8, minHeight: 48, paddingRight: 4 },
  headerSelectorPressed: { opacity: 0.82 },
  outputContent: { flexGrow: 1, padding: 16 },
  pickerContent: { gap: 8 }
});

const stylesClasses = {
  "screen": "flex-1",
  "headerMain": "self-stretch flex-1 justify-center min-w-0 pl-3",
  "headerCopy": "flex-1 min-w-0",
  "headerActions": "items-center flex-row shrink-0",
  "output": "flex-1",
  "emptyScreen": "items-center flex-1 justify-center p-6",
  "emptyPanel": "gap-3 max-w-140 p-6 rounded-[16px] w-full",
  "connectionError": "p-2 gap-1",
  "terminalOption": "min-h-target rounded-[12px] px-3 py-2 flex-row items-center gap-3",
  "terminalOptionText": "flex-1 min-w-0",
  "terminalTitleLine": "flex-row items-center gap-2",
  "serverChip": "max-w-30 text-[12px] border rounded-[12px] px-2 py-0.75"
} as const;
