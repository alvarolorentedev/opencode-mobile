import { UpdateBlockingSheet as OverlaySheet } from '@/features/updates/index';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useEffect, useRef, useState } from 'react';

import type { BackgroundJob, ShellOutput } from '@/shared/protocol/opencode/background-work';
import { requestStatus } from '@/shared/contracts/http-status';
import { formatDuration, formatRelativeTime } from '@/shared/presentation/format';
import { Button } from '@/shared/ui/button';
import { cn } from '@/shared/ui/cn';
import { Icon } from '@/shared/ui/icon';
import { Text } from '@/shared/ui/text';
import { usePalette } from '@/shared/ui/theme/use-palette';

import type { BackgroundActionError } from '../model/background-work';
import { canLoadEarlier, readShellOutputEarlier, readShellOutputTail } from '../model/shell-output';

function useCopy() {
  const { t } = useTranslation();
  const jobKind = (job: BackgroundJob) => t(`chat:background.kind.${job.kind}`);
  const jobTitle = (job: BackgroundJob) => job.title || job.command || job.description || job.path || jobKind(job);
  const status = (job: BackgroundJob) => t(`chat:background.status.${job.status}`);
  const error = (value: BackgroundActionError | undefined) => value ? t(`chat:background.errors.${value}`) : undefined;
  return { t, jobKind, jobTitle, status, error };
}

export function BackgroundWorkBar({ running, canMove, moving, error, onOpen, onMove }: {
  running: number;
  canMove: boolean;
  moving: boolean;
  error?: BackgroundActionError;
  onOpen: () => void;
  onMove: () => void;
}) {
  const { t } = useCopy();
  if (!running && !canMove) return null;
  const label = running ? t('chat:background.runningCount', { count: running }) : t('chat:background.blockingShell');
  return <View testID="chat-background-work" className={cn("gap-1 border-border border-t bg-surface-alt px-3 py-2")}>
    <View className={cn("flex-row items-center gap-2")}>
      {running ? <Pressable accessibilityRole="button" accessibilityLabel={t('chat:background.openLabel', { count: running })}
        className={cn("min-h-target flex-1 min-w-0 flex-row items-center gap-2")} onPress={onOpen}>
        <Icon name="progress-clock" size={18} />
        <Text className={cn("shrink text-foreground")} numberOfLines={1} variant="description">{label}</Text>
        <Icon name="chevron-right" size={18} />
      </Pressable> : <View className={cn("flex-1 min-w-0 flex-row items-center gap-2")}>
        <Icon name="progress-clock" size={18} />
        <Text className={cn("shrink text-foreground")} numberOfLines={1} variant="description">{label}</Text>
      </View>}
      {canMove ? (moving
        ? <ActivityIndicator size="small" />
        : <Button accessibilityLabel={t('chat:background.move')} disabled={moving} onPress={onMove} size="sm" variant="outline" testID="chat-background-move">
          <Text>{t('chat:background.move')}</Text>
        </Button>) : null}
    </View>
    {error ? <Text className={cn("text-destructive")} variant="label">{t(`chat:background.errors.${error}`)}</Text> : null}
  </View>;
}

export function BackgroundWorkSheet<T extends BackgroundJob>({ visible, jobs, loading, error, openFailed, jobKey = (job: T) => job.id, jobIdentity = (job: T) => job.id, ownerLabel, cancelling, unconfirmed, cancelSupported, cancelError, moveError, onCancel, onOpenSession, onViewOutput, canViewOutput = () => true, onRefresh, onClose, testID = 'background-work-sheet' }: {
  visible: boolean;
  jobs: T[];
  loading?: boolean;
  error?: boolean;
  openFailed?: boolean;
  jobKey?: (job: T) => string;
  jobIdentity?: (job: T) => string;
  ownerLabel: (job: T) => string | undefined;
  cancelling: ReadonlySet<string>;
  unconfirmed: ReadonlySet<string>;
  cancelSupported: (job: T) => boolean;
  cancelError?: BackgroundActionError;
  moveError?: BackgroundActionError;
  onCancel: (job: T) => void;
  onOpenSession: (job: T) => void;
  onViewOutput: (job: T) => void;
  canViewOutput?: (job: T) => boolean;
  onRefresh: () => void;
  onClose: () => void;
  testID?: string;
}) {
  const { t, jobKind, jobTitle, status, error: errorLabel } = useCopy();
  const palette = usePalette();
  return <OverlaySheet visible={visible} title={t('chat:background.title')} testID={testID} onClose={onClose}
    headerAction={<Button accessibilityLabel={t('common:actions.refresh')} onPress={onRefresh} size="icon" variant="ghost"><Icon name="refresh" size={18} color={palette.muted} /></Button>}>
    <View className={cn("gap-2")}>
      {error ? <Text className={cn("text-destructive")} variant="label">{t('chat:background.listError')}</Text> : null}
      {openFailed ? <Text className={cn("text-destructive")} variant="label">{t('chat:background.openFailed')}</Text> : null}
      {errorLabel(cancelError) ? <Text className={cn("text-muted-foreground")} variant="label">{errorLabel(cancelError)}</Text> : null}
      {errorLabel(moveError) ? <Text className={cn("text-destructive")} variant="label">{errorLabel(moveError)}</Text> : null}
      {loading && !jobs.length ? <ActivityIndicator size="small" /> : null}
      {!loading && !jobs.length ? <Text className={cn("text-muted-foreground")} variant="description">{t('chat:background.empty')}</Text> : null}
      {jobs.map((job) => {
        const owner = ownerLabel(job) ?? t('chat:background.unknownSession');
        const identity = jobIdentity(job);
        const when = job.completedAt === undefined ? formatRelativeTime(job.startedAt) : formatDuration(job.completedAt - job.startedAt);
        const pending = cancelling.has(identity);
        const uncertain = unconfirmed.has(identity);
        return <View key={jobKey(job)} className={cn("gap-1 border-border border-b pb-2")} testID="background-job">
          <Text className={cn("text-foreground")} numberOfLines={2} variant="title">{jobTitle(job)}</Text>
          <Text className={cn("text-muted-foreground")} variant="description">{[owner, jobKind(job), status(job), when].join(' · ')}</Text>
          {uncertain ? <Text className={cn("text-muted-foreground")} variant="label">{t('chat:background.unconfirmed')}</Text> : null}
          <View className={cn("flex-row flex-wrap justify-end gap-1")}>
            {job.kind === 'subagent' ? <Button accessibilityLabel={t('common:actions.open')} onPress={() => onOpenSession(job)} size="sm" variant="ghost"><Text>{t('common:actions.open')}</Text></Button> : null}
            {job.kind === 'shell' && job.shellId && canViewOutput(job) ? <Button accessibilityLabel={t('chat:background.output')} onPress={() => onViewOutput(job)} size="sm" variant="ghost"><Text>{t('chat:background.output')}</Text></Button> : null}
            {job.status === 'running' ? (pending ? <ActivityIndicator size="small" />
              : cancelSupported(job) ? <Button accessibilityLabel={t('common:actions.stop')} onPress={() => onCancel(job)} size="sm" variant="ghost" testID={`background-job-stop-${identity}`}><Text className={cn("text-destructive")}>{t('common:actions.stop')}</Text></Button>
                : <Text className={cn("text-muted-foreground")} variant="label">{t('chat:background.cancelUnsupported')}</Text>) : null}
          </View>
        </View>;
      })}
    </View>
  </OverlaySheet>;
}

export function ShellOutputSheet({ visible, job, readOutput, onClose }: {
  visible: boolean;
  job?: BackgroundJob;
  readOutput: (input: { cursor?: number; limit?: number }, signal?: AbortSignal) => Promise<ShellOutput>;
  onClose: () => void;
}) {
  const { t } = useCopy();
  const [text, setText] = useState('');
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<'unavailable' | 'failed'>();
  const controller = useRef<AbortController | undefined>(undefined);
  const generation = useRef(0);

  const loadTail = async (reset = false) => {
    const current = ++generation.current;
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    if (reset) {
      setText('');
      setFrom(0);
      setTo(0);
    }
    setLoading(true);
    setError(undefined);
    try {
      const window = await readShellOutputTail(readOutput, next.signal);
      if (next.signal.aborted || current !== generation.current) return;
      setText(window.text);
      setFrom(window.from);
      setTo(window.to);
    } catch (failure) {
      if (next.signal.aborted || current !== generation.current) return;
      setError(requestStatus(failure) === 404 ? 'unavailable' : 'failed');
    } finally {
      if (!next.signal.aborted && current === generation.current) setLoading(false);
    }
  };

  const loadEarlier = async () => {
    const window = { from, to };
    if (loading || !canLoadEarlier(window)) return;
    const current = generation.current;
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setLoading(true);
    setError(undefined);
    try {
      const earlier = await readShellOutputEarlier(readOutput, from, next.signal);
      if (next.signal.aborted || current !== generation.current) return;
      setText((existing) => earlier.text + existing);
      setFrom(earlier.from);
    } catch (failure) {
      if (next.signal.aborted || current !== generation.current) return;
      setError(requestStatus(failure) === 404 ? 'unavailable' : 'failed');
    } finally {
      if (!next.signal.aborted && current === generation.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!visible || !job) return;
    // Deferred so the sheet's first paint is not a synchronous state cascade.
    const timer = setTimeout(() => { void loadTail(true); }, 0);
    return () => {
      clearTimeout(timer);
      generation.current += 1;
      controller.current?.abort();
    };
    // A new job or a reopened sheet reloads the tail.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, job?.id]);

  return <OverlaySheet visible={visible} title={t('chat:background.outputTitle')} testID="shell-output-sheet" onClose={onClose}>
    <View className={cn("gap-2")}>
      <View className={cn("flex-row justify-end gap-1")}>
        {canLoadEarlier({ from, to }) ? <Button disabled={loading} onPress={() => void loadEarlier()} size="sm" variant="ghost"><Text>{t('chat:background.loadEarlier')}</Text></Button> : null}
        <Button disabled={loading} onPress={() => void loadTail()} size="sm" variant="ghost"><Text>{t('common:actions.refresh')}</Text></Button>
      </View>
      {loading ? <ActivityIndicator size="small" /> : null}
      {error ? <Text className={cn("text-muted-foreground")} variant="description">{t(error === 'unavailable' ? 'chat:background.outputUnavailable' : 'chat:background.outputFailed')}</Text> : null}
      {!loading && !error && !text ? <Text className={cn("text-muted-foreground")} variant="description">{t('chat:background.outputEmpty')}</Text> : null}
      {text ? <ScrollView style={styles.outputScroll}><Text selectable style={styles.output} testID="shell-output-text">{text}</Text></ScrollView> : null}
    </View>
  </OverlaySheet>;
}

export function useBackgroundOwnerTitle(jobs: readonly BackgroundJob[], sessions: readonly { id: string; title: string }[]) {
  const titles = new Map(sessions.map((session) => [session.id, session.title]));
  return (sessionId: string) => titles.get(sessionId) || jobs.find((job) => job.sessionId === sessionId)?.title;
}

const styles = StyleSheet.create({
  outputScroll: { maxHeight: 360 },
  output: { fontFamily: 'monospace', fontSize: 12, lineHeight: 18 },
});
