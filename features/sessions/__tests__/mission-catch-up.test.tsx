// @vitest-environment happy-dom

import '../../../tests/helpers/native-primitives';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { MissionRow } from '@/features/sessions/model/mission-control';
import { MissionCatchUp } from '@/features/sessions/ui/mission-catch-up';
import { renderHook } from '../../../tests/helpers/render-hook';

vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'android' }));
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/features/updates/index', () => ({ UpdateBlockingSheet: () => null }));
vi.mock('expo-router', () => ({ usePathname: () => '/' }));
vi.mock('expo-constants', () => ({ default: {} }));
vi.mock('expo-localization', () => ({ getLocales: () => [] }));
vi.mock('expo/fetch', () => ({}));
vi.mock('expo-crypto', () => ({}));
vi.mock('expo-file-system', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

type Element = { type: unknown; props: Record<string, any> };

function findAll(node: unknown, predicate: (element: Element) => boolean, found: Element[] = []) {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, found);
    return found;
  }
  const element = node as Element;
  if (element.props && predicate(element)) found.push(element);
  findAll(element.props?.children, predicate, found);
  return found;
}

const find = (node: unknown, predicate: (element: Element) => boolean) => findAll(node, predicate)[0];

const row = (id: string, overrides: Partial<MissionRow> = {}): MissionRow => ({
  key: id,
  target: { connectionId: 'c', projectPath: '/repo', sessionId: id },
  title: id,
  server: 'Server',
  project: 'Project',
  projectKey: 'c:/repo',
  updatedAt: 10,
  status: 'idle',
  permission: false,
  question: false,
  retrying: false,
  stale: false,
  unread: true,
  archived: false,
  idle: 10,
  ...overrides,
});

function mount(rows: MissionRow[]) {
  const markViewed = vi.fn(async () => true);
  const servers = [{ id: 'c', markViewed }] as never;
  const onOpen = vi.fn(async () => true);
  const runtime = renderHook(MissionCatchUp, { rows, servers, onOpen });
  const tree = () => runtime.result.current as unknown;
  const entry = () => find(tree(), (element) => element.props.testID === 'mission-catch-up');
  const sheet = () => find(tree(), (element) => element.props.testID === 'mission-catch-up-sheet');
  const rowsInSheet = () => findAll(tree(), (element) => element.props.testID === 'catch-up-row');
  const button = (testID: string) => find(tree(), (element) => element.props.testID === testID);
  const open = () => act(() => { entry()!.props.onPress(); });
  const close = () => act(() => { sheet()!.props.onClose(); });
  const skip = (id: string) => act(() => { button(`catch-up-skip-${id}`)!.props.onPress(); });
  const review = (id: string) => act(async () => {
    button(`catch-up-reviewed-${id}`)!.props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return {
    runtime, markViewed, onOpen, tree, entry, sheet, rowsInSheet, button, open, close, skip, review,
    rerender: (next: MissionRow[]) => runtime.rerender({ rows: next, servers, onOpen }),
    empty: () => find(tree(), (element) => element.props.children === 'catchUp.empty'),
  };
}

describe('catch up visit lifecycle', () => {
  it('keeps the entry point and open sheet after skipping the only eligible session', async () => {
    const view = mount([row('a')]);
    await view.open();
    expect(view.sheet()!.props.visible).toBe(true);
    await view.skip('a');
    expect(view.rowsInSheet()).toHaveLength(0);
    expect(view.empty()).toBeDefined();
    expect(view.sheet()!.props.visible).toBe(true);
    expect(view.entry()).toBeDefined();
  });

  it('keeps the open sheet and completion state after skipping every session', async () => {
    const view = mount([row('a'), row('b'), row('c')]);
    await view.open();
    for (const id of ['a', 'b', 'c']) await view.skip(id);
    expect(view.rowsInSheet()).toHaveLength(0);
    expect(view.empty()).toBeDefined();
    expect(view.sheet()!.props.visible).toBe(true);
    expect(view.entry()).toBeDefined();
  });

  it('resets temporary skips when closing and reopening', async () => {
    const view = mount([row('a'), row('b')]);
    await view.open();
    await view.skip('a');
    await view.skip('b');
    await view.close();
    expect(view.sheet()!.props.visible).toBe(false);
    await view.open();
    expect(view.rowsInSheet()).toHaveLength(2);
    expect(view.button('catch-up-skip-a')).toBeDefined();
    expect(view.button('catch-up-skip-b')).toBeDefined();
  });

  it('reviews every eligible session and keeps the sheet until it closes', async () => {
    const view = mount([row('a'), row('b')]);
    await view.open();
    await view.review('a');
    await view.review('b');
    expect(view.markViewed).toHaveBeenCalledWith('a', 10);
    expect(view.markViewed).toHaveBeenCalledWith('b', 10);
    expect(view.sheet()!.props.visible).toBe(true);
    expect(view.empty()).toBeDefined();
    view.rerender([row('a', { unread: false }), row('b', { unread: false })]);
    expect(view.sheet()!.props.visible).toBe(true);
    expect(view.empty()).toBeDefined();
    await view.close();
    expect(view.runtime.result.current).toBeNull();
  });

  it('shows new activity while the current visit queue is empty', async () => {
    const view = mount([row('a')]);
    await view.open();
    await view.skip('a');
    expect(view.empty()).toBeDefined();
    view.rerender([row('a'), row('b', { idle: 20, updatedAt: 20 })]);
    expect(view.rowsInSheet()).toHaveLength(1);
    expect(view.button('catch-up-skip-b')).toBeDefined();
  });

  it('shows a new idle watermark on the same session after it was skipped', async () => {
    const view = mount([row('a', { idle: 20 })]);
    await view.open();
    await view.skip('a');
    expect(view.empty()).toBeDefined();
    view.rerender([row('a', { idle: 21, updatedAt: 20 })]);
    expect(view.rowsInSheet()).toHaveLength(1);
    expect(view.button('catch-up-skip-a')).toBeDefined();
  });

  it('shows a new interaction after an earlier interaction was skipped', async () => {
    const attention = (interactionKey: string) => row('a', {
      status: 'attention', permission: true, interactionKey, updatedAt: 10, unread: false,
    });
    const view = mount([attention('req_1')]);
    await view.open();
    await view.skip('a');
    expect(view.empty()).toBeDefined();
    view.rerender([attention('req_1,req_2')]);
    expect(view.rowsInSheet()).toHaveLength(1);
  });
});
