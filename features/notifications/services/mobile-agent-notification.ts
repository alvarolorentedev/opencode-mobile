import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { i18n } from '@/shared/i18n/index';
import {
  allowsNotificationAlert,
  notificationPolicyForSession,
  type SessionNotificationPreference,
} from '@/shared/preferences/session-notification-policy';

const MOBILE_AGENT_CHANNEL_ID = 'mobile-agent';

function configureMobileAgentChannelAsync() {
  if (Platform.OS !== 'android') return Promise.resolve();
  return Notifications.setNotificationChannelAsync(MOBILE_AGENT_CHANNEL_ID, {
    name: i18n.t('notifications:mobileAgent.channel'),
    importance: AndroidImportance.DEFAULT,
  });
}

export async function notifyMobileAgent(input: {
  title: string;
  message: string;
  connectionScope: string;
  sessionID?: string;
  sessions: readonly { id: string; parentID?: string }[];
  policies: readonly SessionNotificationPreference[];
  signal?: AbortSignal;
}) {
  const ensureActive = () => { if (input.signal?.aborted) throw new Error('The notification request was cancelled.'); };
  const title = input.title.trim(), message = input.message.trim();
  if (!title || title.length > 80 || !message || message.length > 240) throw new Error('Notification text is outside its allowed length.');
  if (Platform.OS === 'web') throw new Error('Local notifications are unavailable on this platform.');
  ensureActive();
  if (!(await Notifications.getPermissionsAsync()).granted) throw new Error('Notification permission is not enabled.');
  ensureActive();

  if (input.policies.some((item) => item.connectionScope === input.connectionScope)) {
    const policy = input.sessionID
      ? notificationPolicyForSession(input.policies, input.connectionScope, input.sessions, input.sessionID)
      : 'muted';
    if (!allowsNotificationAlert(policy, 'attention')) throw new Error('The session notification policy suppressed this alert.');
  }

  await configureMobileAgentChannelAsync();
  ensureActive();
  await Notifications.scheduleNotificationAsync({
    content: { title, body: message, sound: Platform.OS !== 'android' },
    trigger: Platform.OS === 'android' ? { channelId: MOBILE_AGENT_CHANNEL_ID } : null,
  });
}
