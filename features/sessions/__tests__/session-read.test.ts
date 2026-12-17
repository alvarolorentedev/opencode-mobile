import { describe, expect, it } from 'vitest';

import type { Session, SessionStatus } from '@/shared/protocol/opencode/types';
import { getConnectionScope } from '@/shared/contracts/connection-scope';
import { workspaceKey } from '@/shared/contracts/workspace';

import { areSessionListsEqual, sessionUnreadAt } from '../model/session-utils';
import { librarySessions, selectLibrarySessions } from '../model/workspace-library';

const time = (idle?: number, viewed?: number) => ({
  created: 1,
  updated: 1,
  ...(idle === undefined ? {} : { idle }),
  ...(viewed === undefined ? {} : { viewed }),
});

const session = (idle?: number, viewed?: number): Session => ({ id: 's', title: 'Chat', time: time(idle, viewed) }) as Session;
const librarySession = (id: string, updated: number, extra: Partial<Session> = {}): Session => ({
  id, title: id, directory: '/repo', time: { created: 1, updated, ...extra.time }, ...extra,
}) as Session;
const connectionSettings = { serverUrl: 'http://server.test', username: '', password: '', directory: '/repo' };

const connection = {
  id: 'c',
  name: 'Server',
  enabled: true,
  settings: connectionSettings,
} as never;
const lifecycles = new Map([['c', { connection: { status: 'connected' } }]]);
const project = (currentSessionId?: string) => [{ connectionId: 'c', projectPath: '/repo', currentSessionId, sessions: [session(20, 10)] }];
const catalogs = (statuses: Record<string, SessionStatus> = {}) => ({ c: { sessions: [], statuses } });

describe('session read state', () => {
  it('treats a completed run newer than the viewed watermark as unread', () => {
    expect(sessionUnreadAt(session(20, 10))).toBe(20);
    expect(sessionUnreadAt(session(20, 20))).toBeUndefined();
    expect(sessionUnreadAt(session())).toBeUndefined();
  });

  it('notices a viewed-only list change', () => {
    const before = [session(20, 10)];
    const after = [{ ...before[0], time: { ...before[0].time, viewed: 20 } }];
    expect(areSessionListsEqual(before, after)).toBe(false);
  });

  it('marks idle, unviewed rows outside the current selection as unread', () => {
    const unread = librarySessions([connection], project(), lifecycles, catalogs(), [])[0];
    const current = librarySessions([connection], project('s'), lifecycles, catalogs(), [], { connectionId: 'c', projectPath: '/repo' })[0];
    const running = librarySessions([connection], project(), lifecycles, catalogs({ s: { type: 'busy' } }), [])[0];
    const viewed = librarySessions([connection], [{ connectionId: 'c', projectPath: '/repo', sessions: [session(20, 20)] }], lifecycles, catalogs(), [])[0];
    expect(unread.unread).toBe(true);
    expect(current.unread).toBe(false);
    expect(running.unread).toBe(false);
    expect(viewed.unread).toBe(false);
  });

  it('orders the selected chat, then favorites, then the remaining chats by recency', () => {
    const sessions = [
      librarySession('selected', 5),
      librarySession('favorite-old', 20),
      librarySession('favorite-new', 30),
      librarySession('recent', 300),
      librarySession('older', 100),
    ];
    const favorites = ['selected', 'favorite-old', 'favorite-new'].map((sessionId) => ({
      connectionScope: getConnectionScope(connectionSettings), sessionId, projectPath: '/repo', favoritedAt: 1,
    }));
    const projects = [{ connectionId: 'c', projectPath: '/repo', currentSessionId: 'selected', sessions }];

    const rows = librarySessions([connection], projects, lifecycles, { c: { sessions: [], statuses: {
      recent: { type: 'busy' },
    } } }, favorites, {
      connectionId: 'c', projectPath: '/repo',
    });

    expect(rows.map((row) => row.sessionId)).toEqual(['selected', 'favorite-new', 'favorite-old', 'recent', 'older']);
    expect(rows.filter((row) => row.current)).toHaveLength(1);
    expect(selectLibrarySessions(rows, [], {
      showArchived: false,
      hideSubagentChats: true,
      connectionId: 'c',
      projectKey: workspaceKey(rows[0]),
      query: 'favorite',
    }).map((row) => row.sessionId)).toEqual(['favorite-new', 'favorite-old']);
  });

  it('keeps archive and subagent visibility filters independent', () => {
    const root = librarySession('root', 20);
    const subagent = librarySession('subagent', 30, { parentID: 'root' });
    const active = librarySessions([connection], [{ connectionId: 'c', projectPath: '/repo', sessions: [root, subagent] }], lifecycles, catalogs(), []);
    const archivedRoot = {
      ...active[0], session: librarySession('archived-root', 10, { time: { created: 1, updated: 10, archived: 40 } }),
      sessionId: 'archived-root', archived: true,
    };
    const archivedSubagent = {
      ...archivedRoot,
      session: librarySession('archived-subagent', 15, { parentID: 'archived-root', time: { created: 1, updated: 15, archived: 45 } }),
      sessionId: 'archived-subagent',
    };

    const visible = (showArchived: boolean, hideSubagentChats: boolean) => selectLibrarySessions(
      active, [archivedRoot, archivedSubagent], { showArchived, hideSubagentChats },
    ).map((row) => row.sessionId);

    expect(visible(false, false)).toEqual(['subagent', 'root']);
    expect(visible(false, true)).toEqual(['root']);
    expect(visible(true, false)).toEqual(['archived-subagent', 'archived-root', 'subagent', 'root']);
    expect(visible(true, true)).toEqual(['archived-root', 'root']);
  });

  it('moves favorite and selected chats immediately when their state changes', () => {
    const sessions = [librarySession('first', 10), librarySession('second', 20)];
    const projects = [{ connectionId: 'c', projectPath: '/repo', sessions }];
    const favorites = [{ connectionScope: getConnectionScope(connectionSettings), sessionId: 'first', projectPath: '/repo', favoritedAt: 1 }];
    const rows = (currentSessionId?: string, favoriteSessions = favorites) => librarySessions(
      [connection], [{ ...projects[0], currentSessionId }], lifecycles, catalogs(), favoriteSessions,
      currentSessionId ? { connectionId: 'c', projectPath: '/repo' } : undefined,
    ).map((row) => row.sessionId);

    expect(rows()).toEqual(['first', 'second']);
    expect(rows(undefined, [])).toEqual(['second', 'first']);
    expect(rows('second')).toEqual(['second', 'first']);
  });
});
