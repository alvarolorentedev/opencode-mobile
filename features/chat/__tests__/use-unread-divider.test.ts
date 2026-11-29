// @vitest-environment happy-dom

import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useUnreadDivider } from '@/features/chat/ui/content/use-unread-divider';
import { renderHook } from '../../../tests/helpers/render-hook';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
}));

function row(key: string) {
  return { key, type: 'message', entry: { id: key, role: 'assistant', text: key, createdAt: 1, details: [] } } as never;
}

describe('unread divider lifecycle', () => {
  it('keeps the marker while away and advances only once the tail is presented again', async () => {
    const positions = new Map<string, unknown>();
    const followTail = { current: true };
    const initial = {
      identity: 's1', sessionIdentity: 's1', positions, focused: true, followingTail: followTail,
      rows: [row('a'), row('b')],
    };
    const driver = renderHook(useUnreadDivider, initial);
    await act(async () => undefined);
    expect(driver.result.current.boundaryKey).toBeUndefined();
    expect(positions.get('seen:s1')).toBe('b');

    await act(async () => undefined);
    driver.rerender({ ...initial, focused: false, rows: [row('a'), row('b'), row('c')] });
    await act(async () => undefined);
    expect(driver.result.current.boundaryKey).toBe('c');
    expect(positions.get('seen:s1')).toBe('b');

    // Returning to a retained, detached scroll position still shows the marker.
    followTail.current = false;
    driver.rerender({ ...initial, rows: [row('a'), row('b'), row('c')] });
    await act(async () => undefined);
    expect(driver.result.current.boundaryKey).toBe('c');
    expect(positions.get('seen:s1')).toBe('b');

    followTail.current = true;
    driver.rerender({ ...initial, rows: [row('a'), row('b'), row('c')] });
    await act(async () => undefined);
    expect(driver.result.current.boundaryKey).toBeUndefined();
    expect(positions.get('seen:s1')).toBe('c');
    driver.unmount();
  });

  it('does not borrow the previous session marker while switching', async () => {
    const positions = new Map<string, unknown>([['seen:one', 'a']]);
    const followTail = { current: true };
    const driver = renderHook(useUnreadDivider, {
      identity: 'one', sessionIdentity: 'one', positions, focused: false, followingTail: followTail,
      rows: [row('a'), row('b')],
    });
    await act(async () => undefined);
    expect(driver.result.current.boundaryKey).toBe('b');

    driver.rerender({
      identity: 'two', sessionIdentity: 'two', positions, focused: false, followingTail: followTail,
      rows: [row('a'), row('b')],
    });
    await act(async () => undefined);
    expect(driver.result.current.boundaryKey).toBeUndefined();
    driver.unmount();
  });
});
