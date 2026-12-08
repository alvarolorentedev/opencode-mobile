// @vitest-environment happy-dom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AutomationDetail, AutomationSummary } from '@/shared/protocol/services/automation-service';
import { AutomationDetailSheet } from '@/features/sessions/ui/automation-detail-sheet';

vi.mock('@/features/updates/index', async () => {
  const React = await import('react');
  return { UpdateBlockingSheet: ({ children, title, testID }: any) => React.createElement('section', { 'data-testid': testID }, React.createElement('h1', null, title), children) };
});
vi.mock('@/shared/ui/button', async () => {
  const React = await import('react');
  return { Button: ({ children, onPress, testID, variant }: any) => React.createElement('button', { 'data-testid': testID, 'data-variant': variant, onClick: onPress }, children) };
});
vi.mock('@/shared/ui/text-field', async () => {
  const React = await import('react');
  return { FieldDescription: ({ children }: any) => React.createElement('p', null, children) };
});
vi.mock('@/shared/ui/icon', async () => {
  const React = await import('react');
  return { Icon: ({ name }: any) => React.createElement('i', { 'data-icon': name }) };
});
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children }: any) => React.createElement('span', null, children) };
});
vi.mock('@/shared/presentation/format', () => ({ formatTimestamp: (value: number) => String(value) }));
vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    ActivityIndicator: () => React.createElement('i'),
    Pressable: ({ children, onPress }: any) => React.createElement('button', { onClick: onPress }, children),
    ScrollView: ({ children }: any) => React.createElement('div', null, children),
    View: ({ children }: any) => React.createElement('div', null, children),
  };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, string>) =>
  Object.entries(values ?? {}).reduce((result, [name, value]) => result.replace(`{{${name}}}`, value), key) }) }));

const summary: AutomationSummary = {
  id: 'aut_1', name: 'Daily check', projectId: 'project', sessionId: 'ses_1', directory: '/repo',
  trigger: { type: 'at', at: '2026-12-03T09:00', tz: 'Europe/Madrid' }, tz: 'Europe/Madrid', action: 'prompt',
  status: 'active', nextDueAt: 1_798_800_000_000, runCount: 2, lastRunAt: 1_798_700_000_000,
  lastOutcome: 'failed', time: { created: 1_798_000_000_000, updated: 1_798_700_000_000 },
};
const detail: AutomationDetail = {
  id: 'aut_1', name: 'Daily check', projectID: 'project', sessionID: 'ses_1', directory: '/repo',
  trigger: summary.trigger, tz: summary.tz, action: { type: 'prompt', prompt: 'Check the latest changes', to: { session: 'ses_1' } },
  status: 'active', nextDueAt: summary.nextDueAt, runCount: summary.runCount, lastRunAt: summary.lastRunAt,
  lastOutcome: summary.lastOutcome, lastOutput: 'Build failed', state: { step: 1 }, time: summary.time,
};
const codeSummary: AutomationSummary = { ...summary, action: 'code' };
const codeDetail: AutomationDetail = {
  ...detail, action: { type: 'code', code: 'return { ok: true }', args: { mode: 'check' } }, state: { step: 1 },
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onToggle = vi.fn(async () => undefined);
const onDelete = vi.fn(async () => undefined);

function render(nextSummary = summary, nextDetail = detail) {
  act(() => root.render(<AutomationDetailSheet connectionId="server-1" serverName="Build server" summary={nextSummary} detail={nextDetail}
    loading={false} onRefresh={() => undefined} onOpen={async () => true} onToggle={onToggle} onDelete={onDelete} onClose={() => undefined} />));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  onToggle.mockClear();
  onDelete.mockClear();
  render();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('automation details sheet', () => {
  it('shows server-authoritative schedule, action, execution output and advanced data on demand', () => {
    expect(host.querySelector('[data-testid="automation-detail-sheet"]')?.textContent).toContain('Daily check');
    expect(host.textContent).toContain('Europe/Madrid');
    expect(host.textContent).toContain('Check the latest changes');
    expect(host.textContent).toContain('Build failed');
    expect(host.textContent).toContain('automations.outcome.failed');
    expect(host.textContent).toContain('automations.pauseHint');

    const advanced = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('automations.advanced'));
    act(() => advanced?.click());
    expect(host.textContent).toContain('automations.created');
  });

  it('reveals Code Mode arguments and execution state in its collapsed advanced section', () => {
    render(codeSummary, codeDetail);
    const advanced = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('automations.advanced'));
    act(() => advanced?.click());
    expect(host.textContent).toContain('automations.arguments');
    expect(host.textContent).toContain('automations.state');
    expect(host.textContent).toContain('check');
  });

  it('confirms deletion before calling the native mutation', async () => {
    const deleteAction = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('automations.delete'));
    expect(deleteAction).toBeDefined();
    act(() => deleteAction?.click());
    expect(host.textContent).toContain('automations.deleteConfirm');
    expect(onDelete).not.toHaveBeenCalled();
    const confirm = [...host.querySelectorAll('button')].at(-1);
    await act(async () => { confirm?.click(); await Promise.resolve(); });
    expect(onDelete).toHaveBeenCalledOnce();
  });
});
