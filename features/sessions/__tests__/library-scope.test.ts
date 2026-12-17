import { describe, expect, it } from 'vitest';

import { scopedLibraryRows } from '@/features/sessions/model/library-scope';
import { librarySections } from '@/features/sessions/model/library-sections';
import type { LibrarySession } from '@/features/sessions/model/workspace-library';

function row(connectionId: string, id: string, patch: Partial<LibrarySession> = {}): LibrarySession {
  return { connectionId, sessionId: id, projectPath: '/repo', serverName: connectionId,
    session: { id, title: id, directory: '/repo', time: { created: 1, updated: 2 } },
    status: { type: 'idle' }, current: false, favorite: false, unread: false, contract: 'v2', archived: false, ...patch };
}
const groups = [
  { id: 'a', name: 'Build', projects: [{ path: '/repo', label: 'Mobile', checkouts: [
    { directory: '/repo', name: 'main', isMain: true }, { directory: '/tree', name: 'release', branch: 'release', isMain: false },
  ] }] },
  { id: 'b', name: 'Studio', projects: [{ path: '/repo', label: 'Other', checkouts: [{ directory: '/repo', name: 'main', isMain: true }] }] },
] as unknown as Parameters<typeof scopedLibraryRows>[2];

describe('conversation scope', () => {
  const parent = row('a', 'Signing', { favorite: true, current: true });
  const child = row('a', 'Inspect signing', { session: { id: 'child', title: 'Inspect signing', parentID: 'Signing', time: { created: 1, updated: 3 } } });
  const archived = row('a', 'Archived signing', { archived: true });
  const other = row('b', 'Signing');
  const tree = row('a', 'Release checks', { projectPath: '/tree' });
  const rows = [parent, child, archived, other, tree];
  it('scopes identical paths by server and includes project worktrees', () => {
    expect(scopedLibraryRows(rows, { server: 'a', project: '/repo', archived: false, subagents: true }, groups, ''))
      .toEqual([parent, child, tree]);
    expect(scopedLibraryRows(rows, { server: 'a', project: '/repo', workspace: '/tree', archived: false, subagents: true }, groups, ''))
      .toEqual([tree]);
  });
  it('searches favorites and labels with independent archive and subagent visibility', () => {
    expect(scopedLibraryRows(rows, { archived: false, subagents: false }, groups, ' signing ')).toEqual([parent, other]);
    expect(scopedLibraryRows(rows, { server: 'a', archived: true, subagents: true }, groups, 'signing')).toEqual([parent, child, archived]);
    expect(scopedLibraryRows(rows, { archived: false, subagents: true }, groups, 'release')).toEqual([tree]);
    expect(scopedLibraryRows(rows, { archived: false, subagents: true }, groups, 'mobile')).toEqual([parent, child, tree]);
  });
  it('shows each current, favorite, archived and subagent row once', () => {
    const sections = librarySections([...rows, parent], Date.now(), true);
    expect(sections.filter((entry) => entry.kind === 'heading').map((entry) => entry.id))
      .toEqual(['current', 'history', 'archived', 'subagents']);
    expect(sections.filter((entry) => entry.kind === 'session')).toHaveLength(5);
  });
});
