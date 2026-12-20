import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  granted: true,
  schedule: vi.fn(async (_request: unknown) => 'id'),
  channel: vi.fn(async () => undefined),
  responses: [] as ((response: unknown) => void)[],
}));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 4, LOW: 2 },
  getPermissionsAsync: vi.fn(async () => ({ granted: native.granted })),
  scheduleNotificationAsync: native.schedule,
  setNotificationChannelAsync: native.channel,
  addNotificationResponseReceivedListener: (listener: (response: unknown) => void) => { native.responses.push(listener); return { remove() {} }; },
  getLastNotificationResponseAsync: vi.fn(async () => null),
}));

import { clearPluginNotificationCallbacks, notifyPlugin } from '@/features/notifications/services/plugin-notification';

describe('plugin notifications', () => {
  beforeEach(() => {
    native.granted = true;
    native.schedule.mockClear();
    native.channel.mockClear();
  });

  it('deduplicates a repeated declared id until its content changes', async () => {
    const base = { connectionScope: 'scope-dedupe', pluginId: 'alpha', id: 'attention:1', title: 'Alpha', body: 'Needs attention' };
    await expect(notifyPlugin(base)).resolves.toBe(true);
    await expect(notifyPlugin(base)).resolves.toBe(false);
    expect(native.schedule).toHaveBeenCalledTimes(1);
    await expect(notifyPlugin({ ...base, body: 'Still needs attention' })).resolves.toBe(true);
    expect(native.schedule).toHaveBeenCalledTimes(2);
    const identifiers = native.schedule.mock.calls.map(([request]) => (request as { identifier: string }).identifier);
    expect(identifiers[0]).toBe(identifiers[1]);
  });

  it('respects muted session policies, permissions and sound preferences', async () => {
    const input = {
      connectionScope: 'scope-policy', pluginId: 'alpha', id: 'condition', title: 'Alpha', body: 'Blocked',
      sessionId: 'root', sessions: [{ id: 'root' }, { id: 'child', parentID: 'root' }],
      policies: [{ connectionScope: 'scope-policy', sessionId: 'root', policy: 'muted' as const, updatedAt: 1 }],
    };
    await expect(notifyPlugin(input)).resolves.toBe(false);
    expect(native.schedule).not.toHaveBeenCalled();

    native.granted = false;
    await expect(notifyPlugin({ ...input, id: 'denied', policies: [] })).resolves.toBe(false);
    expect(native.schedule).not.toHaveBeenCalled();

    native.granted = true;
    await expect(notifyPlugin({ ...input, id: 'silent', sessionId: 'child', policies: [], sound: false })).resolves.toBe(true);
    const [[request]] = native.schedule.mock.calls.slice(-1) as [[{ content: { sound: boolean; data?: Record<string, string> } }]];
    expect(request.content.sound).toBe(false);
    expect(request.content.data).toMatchObject({ sessionId: 'child', connectionScope: 'scope-policy' });
  });

  it('routes click callbacks by identifier and clears them with the plugin', async () => {
    const onClick = vi.fn();
    await notifyPlugin({ connectionScope: 'scope-click', pluginId: 'beta', id: 'run', title: 'Beta', onClick });
    const [[request]] = native.schedule.mock.calls.slice(-1) as [[{ identifier: string }]];
    const listener = native.responses.at(-1);
    listener?.({ notification: { request: { identifier: request.identifier }, date: 1 } });
    expect(onClick).toHaveBeenCalledOnce();
    clearPluginNotificationCallbacks('scope-click', 'beta');
  });
});
