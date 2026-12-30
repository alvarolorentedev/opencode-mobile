// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApprovalMode } from '@/features/sessions/index';
import { ApprovalModeSheet } from '@/features/chat/ui/approval-mode-sheet';

const labels: Record<string, string> = {
  'chat:composer.approvals': 'Approvals',
  'chat:composer.manualApproval': 'Manual approval',
  'chat:composer.manualApprovalDescription': 'Use session permission rules.',
  'chat:composer.autoApproveEnabled': 'Auto-approve',
  'chat:composer.autoApproveDescription': 'Approve requests while the app is running.',
  'chat:composer.unattended.title': 'Unattended',
  'chat:composer.unattended.description': 'Allow session actions, overriding ordinary permission rules, even when the app is closed.',
  'chat:view.couldNotUpdateAutoApprove': 'Could not update auto-approve.',
};

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => labels[key] ?? key }) }));
vi.mock('react-native', () => ({ View: 'div' }));
vi.mock('@/shared/ui/theme/use-palette', () => ({ usePalette: () => ({ warning: 'warning', text: 'text' }) }));
vi.mock('@/shared/ui/text', async () => {
  const React = await import('react');
  return { Text: ({ children, accessibilityRole }: any) => React.createElement('span', { 'data-alert': accessibilityRole === 'alert' ? 'true' : undefined }, children) };
});
vi.mock('@/shared/ui/icon', async () => {
  const React = await import('react');
  return { Icon: ({ name, testID }: any) => React.createElement('i', { 'data-icon': name, 'data-testid': testID }) };
});
vi.mock('@/shared/ui/list-row', async () => {
  const React = await import('react');
  return {
    ListRow: ({ testID, title, description, left, right, onPress, disabled, accessibilityState }: any) => React.createElement('button', {
      'data-testid': testID,
      'data-title': title,
      'data-description': description,
      'data-left-icon': left?.({ color: 'muted' })?.props?.name,
      'data-right-icon': right?.({ color: 'muted' })?.props?.name,
      'data-checked': String(accessibilityState?.checked),
      disabled,
      onClick: onPress,
    }, title, description),
  };
});
vi.mock('@/features/updates/index', async () => {
  const React = await import('react');
  return { UpdateBlockingSheet: ({ title, children }: any) => React.createElement('section', { 'data-title': title }, children) };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function render(mode: ApprovalMode, overrides: Partial<Parameters<typeof ApprovalModeSheet>[0]> = {}) {
  const props = {
    mode,
    unattendedAvailable: true,
    onClose: vi.fn(),
    onChangeMode: vi.fn(async () => {}),
    ...overrides,
  };
  act(() => root.render(createElement(ApprovalModeSheet, props)));
  return props;
}

const option = (mode: ApprovalMode) => host.querySelector(`[data-testid="approval-mode-${mode}"]`) as HTMLButtonElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('approval mode sheet', () => {
  it.each([
    ['manual', 'shield-outline', 'Manual approval', 'Use session permission rules.'],
    ['auto', 'alert-outline', 'Auto-approve', 'Approve requests while the app is running.'],
    ['unattended', 'lightning-bolt-outline', 'Unattended', 'Allow session actions, overriding ordinary permission rules, even when the app is closed.'],
  ] as const)('renders three equal radio rows with %s selected', (mode, icon, title, description) => {
    render(mode);
    expect(host.querySelector('[data-title="Approvals"]')).not.toBeNull();
    expect(host.querySelectorAll('button')).toHaveLength(3);
    for (const optionMode of ['manual', 'auto', 'unattended'] as const) {
      expect(option(optionMode).dataset.checked).toBe(String(optionMode === mode));
      expect(option(optionMode).dataset.rightIcon).toBe(optionMode === mode ? 'check' : undefined);
    }
    expect(option(mode).dataset.title).toBe(title);
    expect(option(mode).dataset.description).toBe(description);
    expect(option(mode).dataset.leftIcon).toBe(icon);
  });

  it('dismisses without writing when the active mode is selected again', async () => {
    const props = render('manual');
    await act(async () => { option('manual').click(); await Promise.resolve(); });
    expect(props.onChangeMode).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('applies another mode directly and dismisses on success', async () => {
    let finish!: () => void;
    const onChangeMode = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const props = render('manual', { onChangeMode });
    act(() => { option('auto').click(); });
    expect(onChangeMode).toHaveBeenCalledWith('auto');
    expect(option('auto').disabled).toBe(true);
    expect(props.onClose).not.toHaveBeenCalled();
    await act(async () => { finish(); await Promise.resolve(); });
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('retains the confirmed selection and shows the failure', async () => {
    const onChangeMode = vi.fn(async () => { throw new Error('restore failed'); });
    const props = render('unattended', { onChangeMode });
    await act(async () => { option('manual').click(); await Promise.resolve(); });
    expect(onChangeMode).toHaveBeenCalledWith('manual');
    expect(props.onClose).not.toHaveBeenCalled();
    expect(option('unattended').dataset.checked).toBe('true');
    expect(option('manual').dataset.checked).toBe('false');
    expect(host.querySelector('[data-alert="true"]')?.textContent).toBe('restore failed');
    expect(host.querySelector('[data-testid="unattended-confirmation"]')).toBeNull();
  });

  it('disables Unattended when it is unavailable and not already active', () => {
    render('manual', { unattendedAvailable: false });
    expect(option('unattended').disabled).toBe(true);
    expect(option('auto').disabled).toBe(false);
    act(() => root.unmount());
    root = createRoot(host);
    render('unattended', { unattendedAvailable: false });
    expect(option('unattended').disabled).toBe(false);
  });
});
