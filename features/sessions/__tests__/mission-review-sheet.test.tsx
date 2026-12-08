// @vitest-environment happy-dom

import '../../../tests/helpers/native-primitives';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { MissionReviewSheet } from '@/features/sessions/ui/mission-review-sheet';
import type { MissionRow } from '@/features/sessions/model/mission-control';
import { renderHook } from '../../../tests/helpers/render-hook';

vi.mock('react-native', async () => (await import('../../../tests/helpers/native-view-platform')).nativeViewPlatform({ platform: 'android' }));
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/features/updates/index', async () => {
  const { View } = await import('react-native');
  return { UpdateBlockingSheet: ({ visible, children, ...props }: any) => visible ? <View {...props}>{children}</View> : null };
});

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

const find = (node: unknown, testID: string) => findAll(node, (element) => element.props.testID === testID)[0];

const row = (id: string, idle = 10): MissionRow => ({
  key: `c\u0000/repo\u0000${id}`, target: { connectionId: 'c', projectPath: '/repo', sessionId: id },
  title: id, server: 'Server', project: 'Project', projectKey: 'c:/repo', updatedAt: idle,
  status: 'failed', permission: false, question: false, retrying: false, stale: false,
  unread: true, archived: false, idle,
});

function mount(rows: MissionRow[], markViewed: (id: string, idle: number) => Promise<boolean>, revision = 1) {
  const servers = [{ id: 'c', revision, markViewed }] as never;
  const onOpen = vi.fn(async () => true);
  const runtime = renderHook(MissionReviewSheet, { visible: true, title: 'Failed', rows, servers, incomplete: false, onOpen, onClose: () => undefined });
  const tree = () => runtime.result.current as unknown;
  const button = (testID: string) => find(tree(), testID);
  const rerender = (nextRows: MissionRow[], nextRevision = revision) => runtime.rerender({
    visible: true, title: 'Failed', rows: nextRows, servers: [{ id: 'c', revision: nextRevision, markViewed }] as never,
    incomplete: false, onOpen, onClose: () => undefined,
  });
  return { runtime, tree, button, onOpen, rerender };
}

describe('Mission review sheet', () => {
  it('shows All reviewed after the receipt removes the row from the query', async () => {
    const markViewed = vi.fn(async () => true);
    const view = mount([row('a')], markViewed);
    await act(async () => { view.button('mission-review-mark-a')!.props.onPress(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    view.rerender([]);
    expect(findAll(view.tree(), (element) => element.props.children === 'mission.allReviewed')).toHaveLength(1);
  });

  it('keeps failed receipts visible with retry available when the write fails', async () => {
    const markViewed = vi.fn(async () => false);
    const view = mount([row('a')], markViewed);
    await act(async () => { view.button('mission-review-mark-a')!.props.onPress(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(markViewed).toHaveBeenCalledWith('a', 10);
    expect(findAll(view.tree(), (element) => element.props.testID === 'mission-review-row')).toHaveLength(1);
    expect(view.button('mission-review-mark-a')).toBeDefined();
  });

  it('stops the unstarted bulk receipts when the connection binding changes', async () => {
    let finishFirst!: (success: boolean) => void;
    const first = new Promise<boolean>((resolve) => { finishFirst = resolve; });
    const markViewed = vi.fn((id: string) => id === 'a' ? first : Promise.resolve(true));
    const view = mount([row('a'), row('b')], markViewed);
    await act(async () => { view.button('mission-review-all')!.props.onPress(); await Promise.resolve(); });
    view.rerender([row('a'), row('b')], 2);
    await act(async () => { finishFirst(true); await first; await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(markViewed.mock.calls).toEqual([['a', 10]]);
  });

  it('leaves a new run unread and continues the captured batch after an older write', async () => {
    let finishFirst!: (success: boolean) => void;
    const first = new Promise<boolean>((resolve) => { finishFirst = resolve; });
    const markViewed = vi.fn((id: string) => id === 'a' ? first : Promise.resolve(true));
    const view = mount([row('a'), row('b')], markViewed);
    await act(async () => { view.button('mission-review-all')!.props.onPress(); await Promise.resolve(); });
    view.rerender([row('a', 11), row('b')]);
    await act(async () => { finishFirst(true); await first; await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(markViewed.mock.calls).toEqual([['a', 10], ['b', 10]]);
    expect(findAll(view.tree(), (element) => element.props.testID === 'mission-review-row')).toHaveLength(1);
  });
});
