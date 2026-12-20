import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { familyRootId, type SessionNotificationPreference } from '@/shared/preferences/session-notification-policy';

const CHANNEL_SOUND = 'plugin-gui-notifications';
const CHANNEL_SILENT = 'plugin-gui-notifications-silent';
const MAX_DEDUPE = 512;
const dedupe = new Map<string, string>();
const callbacks = new Map<string, () => void>();
let listenerInstalled = false;

type PluginNotificationInput = {
  connectionScope: string;
  pluginId: string;
  id?: string;
  title: string;
  body?: string;
  sessionId?: string;
  projectPath?: string;
  variant?: 'default' | 'error';
  sound?: boolean;
  sessions?: readonly { id: string; parentID?: string }[];
  policies?: readonly SessionNotificationPreference[];
  onClick?: () => void;
};

function hash(value: string) {
  let hashValue = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hashValue ^= value.charCodeAt(index);
    hashValue = Math.imul(hashValue, 16777619);
  }
  return (hashValue >>> 0).toString(16);
}

function notificationIdentifier(connectionScope: string, pluginId: string, id?: string) {
  return `plugin:${connectionScope}:${pluginId}:${id ? hash(id) : hash(`${Date.now()}:${Math.random()}`)}`.slice(0, 180);
}

function installResponseListener() {
  if (listenerInstalled || Platform.OS === 'web') return;
  listenerInstalled = true;
  const handle = (response: Notifications.NotificationResponse | null) => {
    if (!response) return;
    const callback = callbacks.get(response.notification.request.identifier);
    if (!callback) return;
    callbacks.delete(response.notification.request.identifier);
    try { callback(); } catch { /* plugin callbacks are best effort */ }
  };
  Notifications.addNotificationResponseReceivedListener(handle);
  void Notifications.getLastNotificationResponseAsync().then(handle).catch(() => undefined);
}

async function configureChannels() {
  if (Platform.OS !== 'android') return;
  await Promise.all([
    Notifications.setNotificationChannelAsync(CHANNEL_SOUND, {
      name: 'Plugin notifications',
      importance: AndroidImportance.DEFAULT,
    }),
    Notifications.setNotificationChannelAsync(CHANNEL_SILENT, {
      name: 'Plugin notifications (silent)',
      importance: AndroidImportance.LOW,
      sound: null,
      enableVibrate: false,
    }),
  ]);
}

function allowedByPolicies(input: PluginNotificationInput) {
  if (!input.sessionId) return true;
  const policies = input.policies ?? [];
  const sessions = input.sessions ?? [];
  let id = input.sessionId;
  if (sessions.length > 0 && sessions.some((session) => session.id === input.sessionId)) {
    id = familyRootId(sessions, input.sessionId) ?? input.sessionId;
  } else {
    const root = policies.find((entry) => entry.connectionScope === input.connectionScope && entry.sessionId === input.sessionId);
    if (root) id = root.sessionId;
  }
  const policy = policies.find((entry) => entry.connectionScope === input.connectionScope && entry.sessionId === id)?.policy ?? 'default';
  if (policy === 'muted') return false;
  return policy === 'attention' || policy === 'all' || policy === 'default';
}

export async function notifyPlugin(input: PluginNotificationInput): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const title = input.title.trim().slice(0, 120);
  const body = (input.body ?? '').trim().slice(0, 400);
  if (!title) return false;
  const identifier = notificationIdentifier(input.connectionScope, input.pluginId, input.id);
  const fingerprint = hash(JSON.stringify([title, body, input.variant ?? 'default', input.sound !== false, input.sessionId ?? '', input.projectPath ?? '']));
  if (!allowedByPolicies(input)) return false;
  try {
    const permissions = await Notifications.getPermissionsAsync();
    if (!permissions.granted) return false;
  } catch {
    return false;
  }
  if (input.id) {
    const key = `${input.connectionScope}:${input.pluginId}:${input.id}`;
    if (dedupe.get(key) === fingerprint) return false;
    dedupe.delete(key);
    dedupe.set(key, fingerprint);
    if (dedupe.size > MAX_DEDUPE) {
      const first = dedupe.keys().next().value;
      if (first !== undefined) dedupe.delete(first);
    }
  }
  const soundEnabled = input.sound !== false;
  installResponseListener();
  await configureChannels();
  if (input.onClick) callbacks.set(identifier, input.onClick);
  else callbacks.delete(identifier);
  try {
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title,
        body,
        sound: soundEnabled && Platform.OS !== 'android',
        ...(input.sessionId ? {
          data: {
            sessionId: input.sessionId,
            ...(input.projectPath ? { projectPath: input.projectPath } : {}),
            connectionScope: input.connectionScope,
          },
        } : {}),
      },
      trigger: Platform.OS === 'android' ? { channelId: soundEnabled ? CHANNEL_SOUND : CHANNEL_SILENT } : null,
    });
    return true;
  } catch {
    return false;
  }
}

export function clearPluginNotificationCallbacks(connectionScope: string, pluginId: string) {
  const prefix = `plugin:${connectionScope}:${pluginId}:`;
  for (const key of [...callbacks.keys()]) if (key.startsWith(prefix)) callbacks.delete(key);
  const dedupePrefix = `${connectionScope}:${pluginId}:`;
  for (const key of [...dedupe.keys()]) if (key.startsWith(dedupePrefix)) dedupe.delete(key);
}
