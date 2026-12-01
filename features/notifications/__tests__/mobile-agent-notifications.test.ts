import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  granted: true,
  scheduled: [] as unknown[],
  channels: [] as unknown[],
  permissionRequests: 0,
}));

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-constants', () => ({ default: { appOwnership: 'standalone' } }));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3, LOW: 2 },
  getPermissionsAsync: async () => ({ granted: h.granted }),
  requestPermissionsAsync: async () => { h.permissionRequests += 1; return { granted: true }; },
  setNotificationChannelAsync: async (...args: unknown[]) => { h.channels.push(args); },
  scheduleNotificationAsync: async (value: unknown) => { h.scheduled.push(value); return 'notification'; },
  dismissNotificationAsync: async () => {},
  setNotificationHandler: () => {},
}));
vi.mock('expo-background-task', () => ({ BackgroundTaskResult: { Success: 1 }, BackgroundTaskStatus: { Available: 1 } }));
vi.mock('expo-task-manager', () => ({ isTaskDefined: () => true, isTaskRegisteredAsync: async () => false, defineTask: () => {} }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } }));
vi.mock('@/shared/i18n/index', () => ({ i18n: { t: (key: string) => key } }));
vi.mock('@/shared/platform/activity-notifications', () => ({ isActivityCompletionManaged: () => false }));

// eslint-disable-next-line import/first -- Vitest hoists the module mocks above this import.
import { notifyMobileAgent } from '@/features/notifications/services/mobile-agent-notification';

const base = {
  title: 'Build ready', message: 'The build finished.', connectionScope: 'server-a',
  sessions: [{ id: 'root' }, { id: 'child', parentID: 'root' }], policies: [],
};

describe('mobile agent notifications', () => {
  beforeEach(() => {
    h.granted = true;
    h.scheduled = [];
    h.channels = [];
    h.permissionRequests = 0;
  });

  it('schedules a local alert on its own Android channel without prompting', async () => {
    await notifyMobileAgent(base);
    expect(h.channels).toEqual([['mobile-agent', { name: 'notifications:mobileAgent.channel', importance: 3 }]]);
    expect(h.scheduled).toEqual([{
      content: { title: 'Build ready', body: 'The build finished.', sound: false },
      trigger: { channelId: 'mobile-agent' },
    }]);
    expect(h.permissionRequests).toBe(0);
  });

  it('does not request permission and honors a muted parent session policy', async () => {
    h.granted = false;
    await expect(notifyMobileAgent(base)).rejects.toThrow('permission');
    expect(h.permissionRequests).toBe(0);
    expect(h.scheduled).toHaveLength(0);

    h.granted = true;
    await expect(notifyMobileAgent({ ...base, sessionID: 'child', policies: [
      { connectionScope: 'server-a', sessionId: 'root', policy: 'muted', updatedAt: 1 },
    ] })).rejects.toThrow('suppressed');
    expect(h.scheduled).toHaveLength(0);
  });
});
