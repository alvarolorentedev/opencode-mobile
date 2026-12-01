import { describe, expect, it, vi } from 'vitest';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client';
import { DEFAULT_CLIENT_MCP_SETTINGS, parseClientMcpSettings, shouldResetClientMcp } from '@/shared/contracts/client-mcp';
import { clientMcpBaseUrl, screenshotEligible, supportsClientMcp } from '@/features/client-mcp/model/client-mcp';
import { createScreenshotApprovalRequester } from '@/features/client-mcp/services/screenshot-approval';
import { notifyArguments, speakArguments } from '@/features/client-mcp/services/tools';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));

const settings = (overrides: Partial<OpencodeConnectionSettings> = {}) => ({
  serverUrl: 'https://code.example/base/api?tenant=1', username: 'alice', password: 'first', directory: '',
  ...overrides,
}) as OpencodeConnectionSettings;

describe('Client MCP connection and capability rules', () => {
  it('defaults persisted capabilities off and accepts only explicit booleans', () => {
    expect(parseClientMcpSettings(undefined)).toEqual(DEFAULT_CLIENT_MCP_SETTINGS);
    expect(parseClientMcpSettings({ enabled: true, capabilities: { screenshot: true, speak: 1, notify: true, extra: true } }))
      .toEqual({ enabled: true, capabilities: { screenshot: true, speak: false, notify: true } });
  });

  it('requires V2 and gates servers below 2.1.4 or with unknown versions', () => {
    expect(supportsClientMcp('v1', '2.4.2')).toBe(false);
    expect(supportsClientMcp('v2', '2.1.3')).toBe(false);
    expect(supportsClientMcp('v2', '2.1.4')).toBe(true);
    expect(supportsClientMcp('v2', '2.4.2')).toBe(true);
    expect(supportsClientMcp('v2', undefined)).toBeUndefined();
  });

  it('keeps URL path and query while removing the REST api suffix', () => {
    expect(clientMcpBaseUrl('https://code.example/base/api?tenant=1')).toBe('https://code.example/base?tenant=1');
  });

  it('allows capture only on regular app screens', () => {
    expect(screenshotEligible('/session/abc')).toBe(true);
    expect(screenshotEligible('/settings')).toBe(false);
    expect(screenshotEligible('/onboarding')).toBe(false);
  });

  it('requires renewed consent after manual credential changes, but preserves same Cloud Link machine consent', () => {
    expect(shouldResetClientMcp(settings(), settings({ password: 'second' }))).toBe(true);
    const cloud = settings({ connect: { controlPlaneUrl: 'https://cloud.example', machineId: 'machine-1' } } as Partial<OpencodeConnectionSettings>);
    expect(shouldResetClientMcp(cloud, { ...cloud, password: 'renewed', headers: { token: 'new' } })).toBe(false);
    expect(shouldResetClientMcp(cloud, { ...cloud, serverUrl: 'https://another-machine.example' })).toBe(true);
  });

  it('allows only one pending screenshot approval and resolves explicitly', async () => {
    const publish = vi.fn();
    const approval = createScreenshotApprovalRequester(publish);
    const requested = approval.request({ sessionTitle: 'Ship the change' });
    expect(publish).toHaveBeenLastCalledWith({ sessionTitle: 'Ship the change' });
    await expect(approval.request({ sessionTitle: 'Another session' })).rejects.toThrow();
    approval.approve();
    await expect(requested).resolves.toBe(true);
    expect(publish).toHaveBeenLastCalledWith(undefined);
  });

  it('bounds tool arguments before native work starts', () => {
    expect(speakArguments.safeParse({ text: 'Speak this' }).success).toBe(true);
    expect(speakArguments.safeParse({ text: 'x'.repeat(501) }).success).toBe(false);
    expect(notifyArguments.safeParse({ title: 'Update', message: 'Ready' }).success).toBe(true);
    expect(notifyArguments.safeParse({ title: 'x'.repeat(81), message: 'Ready' }).success).toBe(false);
  });
});
