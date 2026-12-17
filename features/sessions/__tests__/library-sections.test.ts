import { describe, expect, it } from 'vitest';

import { librarySections } from '@/features/sessions/model/library-sections';
import type { LibrarySession } from '@/features/sessions/model/workspace-library';

function row(id: string, updated: number, patch: Partial<LibrarySession> = {}): LibrarySession {
  return {
    connectionId: 'server', projectPath: '/repo', sessionId: id,
    session: { id, title: id, directory: '/repo', time: { created: updated, updated } },
    status: { type: 'idle' }, serverName: 'Server', current: false, favorite: false,
    unread: false, contract: 'v2', archived: false, ...patch,
  };
}

describe('conversation sections', () => {
  it('places current and favorite conversations before date groups without duplicating them', () => {
    const now = new Date(2026, 11, 16, 12).getTime();
    const yesterday = new Date(2026, 11, 15, 12).getTime();
    const entries = librarySections([
      row('favorite', now, { favorite: true }), row('recent', now),
      row('current', now, { current: true, favorite: true }), row('older', yesterday),
    ], now);
    expect(entries.filter((entry) => entry.kind === 'heading').map((entry) => entry.id))
      .toEqual(['current', 'favorites', 'today', 'yesterday']);
    expect(entries.filter((entry) => entry.kind === 'session')).toHaveLength(4);
  });
});
