import { findSessionForNavigation, listSessions, readSessionSettlement } from '@/shared/protocol/services/session-service';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as BackgroundTask from 'expo-background-task';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { resolveConnectionCredentials } from '@/shared/storage/connection-profiles';
import { telemetry } from '@/shared/observability/client';
import { isActivityCompletionManaged } from '@/shared/platform/activity-notifications';
import { i18n } from '@/shared/i18n/index';
import { buildClient, detectServerContract, type OpencodeConnectionSettings } from '@/shared/protocol/opencode/client';
import { parsePendingNotificationSessions, pendingNotificationKey, serializePendingNotificationSessions, type PendingNotificationSession } from '@/features/notifications/model/notification-pending';
import { PENDING_NOTIFICATION_SESSIONS_STORAGE_KEY, SESSION_NOTIFICATION_POLICIES_STORAGE_KEY } from '@/shared/storage/keys';
import {
  allowsNotificationAlert,
  parseSessionNotificationPolicies,
  notificationPolicyForSession,
  sessionNotificationPolicy,
  type SessionNotificationPreference,
  type SessionNotificationPolicy,
} from '@/shared/preferences/session-notification-policy';

const TASK_FINISHED_CHANNEL_ID = 'task-finished-silent';
const TASK_ATTENTION_CHANNEL_ID = 'task-attention';
const CHAT_COMPLETION_TASK_NAME = 'opencode-chat-completion-monitor';
const BACKGROUND_MINIMUM_INTERVAL_MINUTES = 15;

export type CompletionOutcome = 'finished' | 'failed';

export type NotificationDebugStatus = {
  platform: string;
  appOwnership?: string;
  notificationsSupported: boolean;
  backgroundMonitoringSupported: boolean;
  initialized: boolean;
  permissionGranted: boolean;
  permissionStatus: string;
  canAskAgain: boolean;
  backgroundTaskRegistered: boolean;
  backgroundTaskStatus: string;
  pendingSessionCount: number;
};

let initialized = false;
let pendingWrites: Promise<unknown> = Promise.resolve();

function withPendingSessions<T>(operation: () => Promise<T>): Promise<T> {
  // ponytail: one queue per JS runtime; use a transactional store if multiple
  // processes ever need to mutate this record concurrently.
  const result = pendingWrites.then(operation);
  pendingWrites = result.catch(() => undefined);
  return result;
}

function canUseNotifications() {
  return Platform.OS !== 'web';
}

function canUseBackgroundMonitoring() {
  return Platform.OS !== 'web' && Constants.appOwnership !== 'expo';
}

function getBackgroundTaskStatusLabel(value: BackgroundTask.BackgroundTaskStatus | null) {
  if (value == null) {
    return 'unknown';
  }

  const match = Object.entries(BackgroundTask.BackgroundTaskStatus).find(([, statusValue]) => statusValue === value);
  return match?.[0] || String(value);
}

async function readPendingNotificationSessions() {
  // A failed read must abort mutations, never masquerade as an empty store.
  const raw = await AsyncStorage.getItem(PENDING_NOTIFICATION_SESSIONS_STORAGE_KEY);
  if (!raw) return {} as Record<string, PendingNotificationSession>;
  let pending: Record<string, PendingNotificationSession>;
  try {
    pending = parsePendingNotificationSessions(raw);
  } catch {
    // Malformed JSON cannot be attributed to any connection; drop it so a bad
    // value does not block later writes.
    await AsyncStorage.removeItem(PENDING_NOTIFICATION_SESSIONS_STORAGE_KEY).catch(() => undefined);
    return {} as Record<string, PendingNotificationSession>;
  }
  // Remove legacy secret/unknown fields only after a successful read/parse.
  // Write errors propagate without being confused with malformed JSON.
  if (serializePendingNotificationSessions(pending) !== raw) await writePendingNotificationSessions(pending);
  return pending;
}

// Background work cannot read the app store. A failed preference read is not
// "Default": it suppresses optional alerts while monitoring/clearing continues.
async function readStoredNotificationPolicies(): Promise<{ policies: SessionNotificationPreference[]; failed: boolean }> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_NOTIFICATION_POLICIES_STORAGE_KEY);
    return { policies: raw ? parseSessionNotificationPolicies(raw) : [], failed: false };
  } catch {
    return { policies: [], failed: true };
  }
}

async function writePendingNotificationSessions(value: Record<string, PendingNotificationSession>) {
  if (Object.keys(value).length === 0) {
    await AsyncStorage.removeItem(PENDING_NOTIFICATION_SESSIONS_STORAGE_KEY);
    return;
  }

  // The serializer only keeps the explicit non-secret DTO fields.
  await AsyncStorage.setItem(PENDING_NOTIFICATION_SESSIONS_STORAGE_KEY, serializePendingNotificationSessions(value));
}

function completePendingNotification(key: string, pending: PendingNotificationSession, notify?: () => Promise<void>) {
  return withPendingSessions(async () => {
    const current = await readPendingNotificationSessions();
    if (current[key]?.requestedAt !== pending.requestedAt) return;
    await notify?.();
    delete current[key];
    await writePendingNotificationSessions(current);
    await dismissAttentionNotification(pending.connectionScope, pending.sessionId);
  });
}

function buildTaskFinishedContent(title: string, body: string): Notifications.NotificationContentInput {
  return {
    title,
    body,
    sound: Platform.OS !== 'android',
  };
}

// Non-secret routing payload shared by completion and attention notifications.
// It mirrors the Android activity notification link so a tap opens the owning
// connection, project, and session.
type NotificationRouteData = {
  sessionId: string;
  projectPath?: string;
  connectionScope?: string;
};

function routeData(input: NotificationRouteData): Record<string, string> {
  return {
    sessionId: input.sessionId,
    ...(input.projectPath ? { projectPath: input.projectPath } : {}),
    ...(input.connectionScope ? { connectionScope: input.connectionScope } : {}),
  };
}

async function scheduleLocalNotification(title: string, body: string, data?: Record<string, string>) {
  if (!canUseNotifications()) {
    return null;
  }

  try {
    await configureNotificationChannelAsync();
    const id = await Notifications.scheduleNotificationAsync({
      content: { ...buildTaskFinishedContent(title, body), ...(data ? { data } : {}) },
      trigger: Platform.OS === 'android' ? { channelId: TASK_FINISHED_CHANNEL_ID } : null,
    });
    return id;
  } catch (error) {
    telemetry.warn('notification.schedule.failed', { kind: 'completion' });
    throw error;
  }
}

async function scheduleTaskFinishedNotification(input: {
  sessionTitle?: string;
  outcome: CompletionOutcome;
  data: Record<string, string>;
}) {
  const failed = input.outcome === 'failed';
  await scheduleLocalNotification(
    i18n.t(failed ? 'notifications:taskFinished.failedTitle' : 'notifications:taskFinished.title'),
    input.sessionTitle?.trim() || i18n.t(failed ? 'notifications:taskFinished.failedBodyFallback' : 'notifications:taskFinished.bodyFallback'),
    input.data,
  );
}

async function configureAttentionChannelAsync() {
  if (Platform.OS !== 'android' || !canUseNotifications()) {
    return;
  }

  await Notifications.setNotificationChannelAsync(TASK_ATTENTION_CHANNEL_ID, {
    name: i18n.t('notifications:attention.channel'),
    importance: AndroidImportance.DEFAULT,
  });
}

// One needs-input entry per chat: a new block episode updates the existing
// notification instead of stacking another entry for the same session.
function attentionNotificationIdentifier(connectionScope: string, sessionId: string) {
  return `attention:${connectionScope}:${sessionId}`;
}

async function dismissAttentionNotification(connectionScope: string, sessionId: string) {
  if (!canUseNotifications()) return;
  await Notifications.dismissNotificationAsync(attentionNotificationIdentifier(connectionScope, sessionId)).catch(() => undefined);
}

async function scheduleAttentionNotification(pending: PendingNotificationSession) {
  if (!canUseNotifications()) {
    return;
  }

  try {
    await configureAttentionChannelAsync();

    await Notifications.scheduleNotificationAsync({
      identifier: attentionNotificationIdentifier(pending.connectionScope, pending.sessionId),
      content: {
        title: pending.sessionTitle?.trim() || i18n.t('notifications:activity.untitled'),
        body: i18n.t('notifications:activity.needsInput'),
        sound: Platform.OS !== 'android',
        data: routeData({ sessionId: pending.sessionId, projectPath: pending.projectPath, connectionScope: pending.connectionScope }),
      },
      trigger: Platform.OS === 'android' ? { channelId: TASK_ATTENTION_CHANNEL_ID } : null,
    });
  } catch (error) {
    telemetry.warn('notification.schedule.failed', { kind: 'attention' });
    throw error;
  }
}

if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(CHAT_COMPLETION_TASK_NAME)) {
  TaskManager.defineTask(CHAT_COMPLETION_TASK_NAME, async () => {
    try {
      const pendingByKey = await withPendingSessions(readPendingNotificationSessions);
      const pendingSessions = Object.entries(pendingByKey);
      const policyRead = await readStoredNotificationPolicies();

      if (pendingSessions.length === 0) {
        return BackgroundTask.BackgroundTaskResult.Success;
      }

      const loadWorkspace = async (pending: PendingNotificationSession) => {
        // Resolve credentials for this workspace, including when it is not the active one.
        const credentials = await resolveConnectionCredentials(pending.settings).catch(() => undefined);
        if (!credentials) return;
        const settings: OpencodeConnectionSettings = { ...pending.settings, ...credentials, directory: pending.projectPath };
        const contract = (await detectServerContract(settings).catch(() => ({ contract: 'v2' as const }))).contract;
        const client = buildClient(settings, contract);
        return { client, ...await listSessions(client) };
      };
      const workspaces = new Map<string, ReturnType<typeof loadWorkspace>>();
      for (const [key, pending] of pendingSessions) {
        if (!pending.projectPath) {
          await completePendingNotification(key, pending);
          continue;
        }
        try {
          const workspaceKey = JSON.stringify([pending.settings.serverUrl, pending.settings.username, pending.projectPath]);
          let read = workspaces.get(workspaceKey);
          if (!read) {
            read = loadWorkspace(pending);
            workspaces.set(workspaceKey, read);
          }
          const workspace = await read;
          if (!workspace) continue;
          const { client, statuses, sessions } = workspace;
          const settlement = await readSessionSettlement(client, pending.sessionId, statuses[pending.sessionId], pending.requestedAt);
          if (settlement.state === 'running' || settlement.state === 'retrying' || settlement.state === 'unknown') continue;
          // A remotely archived running session leaves the active list. Read
          // that one summary directly so its completion is not mistaken for a
          // deletion; no archived catalog is fetched.
          const session = sessions.find((item: { id: string; title?: string; parentID?: string }) => item.id === pending.sessionId)
            ?? await findSessionForNavigation(client, pending.sessionId).catch(() => undefined);
          const policy = policyRead.failed
            ? 'muted' as const
            : pending.rootSessionId
              ? sessionNotificationPolicy(policyRead.policies, pending.connectionScope, pending.rootSessionId)
              : session && !session.parentID
                ? sessionNotificationPolicy(policyRead.policies, pending.connectionScope, pending.sessionId)
                : notificationPolicyForSession(policyRead.policies, pending.connectionScope, sessions, pending.sessionId);
          if (settlement.state === 'blocked') {
            await raisePendingAttention(pending.connectionScope, pending.sessionId, 'blocked', policy).catch(() => undefined);
            continue;
          }
          if (!session || settlement.state === 'aborted') {
            // A deleted session or an interrupted run is dropped without an alert.
            await completePendingNotification(key, pending);
            continue;
          }
          // Re-check ownership after the network read: a new prompt for this
          // session must not be notified or removed by the older monitor pass.
          await completePendingNotification(key, pending, () => notifyTaskFinished({
            sessionId: pending.sessionId,
            sessionTitle: session.title || pending.sessionTitle,
            projectPath: pending.projectPath,
            connectionScope: pending.connectionScope,
            outcome: settlement.state === 'failed' ? 'failed' : 'finished',
            policy,
          }));
        } catch {
          continue;
        }
      }

      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

async function configureNotificationChannelAsync() {
  if (Platform.OS !== 'android' || !canUseNotifications()) {
    return;
  }

  await Notifications.setNotificationChannelAsync(TASK_FINISHED_CHANNEL_ID, {
    name: 'Task finished',
    importance: AndroidImportance.LOW,
    sound: null,
    enableVibrate: false,
  });
}

export async function ensureNotificationPermissionsAsync() {
  if (!canUseNotifications()) {
    return null;
  }

  await configureNotificationChannelAsync();

  const current = await Notifications.getPermissionsAsync();
  const permissions = current.granted || !current.canAskAgain
    ? current
    : await Notifications.requestPermissionsAsync();
  return permissions;
}

export async function getNotificationDebugStatusAsync(): Promise<NotificationDebugStatus> {
  const permissions = canUseNotifications() ? await Notifications.getPermissionsAsync() : null;
  const backgroundTaskRegistered = canUseBackgroundMonitoring()
    ? await TaskManager.isTaskRegisteredAsync(CHAT_COMPLETION_TASK_NAME)
    : false;
  const backgroundTaskStatus = canUseBackgroundMonitoring()
    ? getBackgroundTaskStatusLabel(await BackgroundTask.getStatusAsync())
    : 'unsupported';
  const pendingSessionCount = Object.keys(await withPendingSessions(readPendingNotificationSessions)).length;

  return {
    platform: Platform.OS,
    appOwnership: Constants.appOwnership || undefined,
    notificationsSupported: canUseNotifications(),
    backgroundMonitoringSupported: canUseBackgroundMonitoring(),
    initialized,
    permissionGranted: permissions?.granted ?? false,
    permissionStatus: permissions?.status ?? 'unavailable',
    canAskAgain: permissions?.canAskAgain ?? false,
    backgroundTaskRegistered,
    backgroundTaskStatus,
    pendingSessionCount,
  };
}

async function registerBackgroundTaskAsync() {
  if (!canUseBackgroundMonitoring()) {
    return;
  }

  const status = await BackgroundTask.getStatusAsync();
  if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
    return;
  }

  const registered = await TaskManager.isTaskRegisteredAsync(CHAT_COMPLETION_TASK_NAME);
  if (registered) {
    return;
  }

  await BackgroundTask.registerTaskAsync(CHAT_COMPLETION_TASK_NAME, {
    minimumInterval: BACKGROUND_MINIMUM_INTERVAL_MINUTES,
  });
}

export async function initializeNotifications() {
  if (initialized || !canUseNotifications()) {
    return;
  }

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: Platform.OS !== 'android',
      shouldSetBadge: false,
    }),
  });

  await configureNotificationChannelAsync();
  await registerBackgroundTaskAsync();
  initialized = true;
}

export async function trackPendingTaskFinishedNotification(input: PendingNotificationSession, onlyIfAbsent = false) {
  return withPendingSessions(async () => {
    const current = await readPendingNotificationSessions();
    const key = pendingNotificationKey(input.connectionScope, input.sessionId);
    if (onlyIfAbsent && current[key]) return current[key];
    current[key] = input;
    await writePendingNotificationSessions(current);
    return input;
  });
}

// The persisted store is the single source of truth for in-flight completion
// tracking. Callers read it scoped to their connection instead of mirroring the
// records locally.
export async function listPendingTaskFinishedNotifications(connectionScope?: string) {
  return withPendingSessions(async () => {
    const all = await readPendingNotificationSessions();
    return connectionScope
      ? Object.values(all).filter((pending) => pending.connectionScope === connectionScope)
      : Object.values(all);
  });
}

export async function clearPendingTaskFinishedNotification(connectionScope: string, sessionId: string, requestedAt?: number) {
  return withPendingSessions(async () => {
    const current = await readPendingNotificationSessions();
    const key = pendingNotificationKey(connectionScope, sessionId);
    if (!current[key]) return false;
    if (requestedAt !== undefined && current[key].requestedAt !== requestedAt) return false;
    delete current[key];
    await writePendingNotificationSessions(current);
    await dismissAttentionNotification(connectionScope, sessionId);
    return true;
  });
}

// Notification copy is translated here, at the lib boundary, so callers pass
// only the session title and never render notification strings themselves.
// Completion carries a non-secret route payload so a tap can open the owning
// connection, project, and session.
export async function notifyTaskFinished(input: {
  sessionId: string;
  sessionTitle?: string;
  projectPath?: string;
  connectionScope?: string;
  outcome?: CompletionOutcome;
  policy?: SessionNotificationPolicy;
}) {
  if (isActivityCompletionManaged(input.connectionScope)) return;
  const kind = (input.outcome ?? 'finished') === 'failed' ? 'failure' : 'completion';
  if (!allowsNotificationAlert(input.policy ?? 'default', kind)) return;
  await scheduleTaskFinishedNotification({
    sessionTitle: input.sessionTitle,
    outcome: input.outcome ?? 'finished',
    data: routeData(input),
  });
}

// Records the last attention marker for a pending record and reports whether an
// alert should be posted now. Repeated polls while a task stays blocked return
// undefined, so a needs-input alert fires once per block episode; resolving the
// block clears the marker so a later block alerts again.
async function claimPendingAttention(connectionScope: string, sessionId: string, key: string) {
  return withPendingSessions(async () => {
    const current = await readPendingNotificationSessions();
    const record = current[pendingNotificationKey(connectionScope, sessionId)];
    if (!record || record.attentionKey === key) return undefined;
    record.attentionKey = key;
    await writePendingNotificationSessions(current);
    return { ...record };
  });
}

export async function clearPendingAttention(connectionScope: string, sessionId: string) {
  const cleared = await withPendingSessions(async () => {
    const current = await readPendingNotificationSessions();
    const record = current[pendingNotificationKey(connectionScope, sessionId)];
    if (!record?.attentionKey) return false;
    delete record.attentionKey;
    await writePendingNotificationSessions(current);
    return true;
  });
  // The request was answered, rejected, or cancelled: its alert is no longer
  // actionable, so remove it instead of leaving it in the notification shade.
  await dismissAttentionNotification(connectionScope, sessionId);
  return cleared;
}

// Local, best-effort needs-input alert for a task already tracked by this
// connection. Callers must skip it while the app is foregrounded, where the
// in-app prompt is already visible.
export async function raisePendingAttention(connectionScope: string, sessionId: string, key: string, policy: SessionNotificationPolicy = 'default') {
  if (!allowsNotificationAlert(policy, 'attention')) return false;
  const pending = await claimPendingAttention(connectionScope, sessionId, key);
  if (!pending) return false;
  await scheduleAttentionNotification(pending);
  return true;
}
