// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';

import { renderHook } from '../../../tests/helpers/render-hook';
import { useUnattendedActions } from '../ui/use-unattended-actions';

const sessionPermissions = { prepare: vi.fn(), apply: vi.fn() };

describe('unattended action availability', () => {
  it('requires a connected OpenCode 2.7.0 server', () => {
    const render = (status: string, version?: string) => renderHook(useUnattendedActions, {
      currentSessionId: 'ses_1', sessionPermissions, isV2: true, connection: { status, ...(version ? { version } : {}) },
    }).result.current.unattendedAvailable;
    expect(render('connected', '2.7.0')).toBe(true);
    expect(render('connected', '2.8.1')).toBe(true);
    expect(render('connected', '2.6.7')).toBe(false);
    expect(render('connected')).toBe(false);
    expect(render('idle', '2.7.0')).toBe(false);
  });
});
