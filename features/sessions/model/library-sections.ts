import { sessionKey } from '@/shared/contracts/workspace';
import type { LibrarySession } from './workspace-library';
import { compareStrings } from '@/shared/utilities/compare-labels';

export type LibraryEntry = { kind: 'heading'; id: string; date?: number } | { kind: 'session'; id: string; row: LibrarySession };

export function librarySections(rows: readonly LibrarySession[], now: number, searching = false): LibraryEntry[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const groups = new Map<string, { date?: number; rows: LibrarySession[] }>();
  const seen = new Set<string>();
  const ordered = [...rows].sort((a, b) => b.session.time.updated - a.session.time.updated || compareStrings(sessionKey(a), sessionKey(b)));
  for (const row of ordered) {
    const key = sessionKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    const day = new Date(row.archived ? row.session.time.archived ?? row.session.time.updated : row.session.time.updated);
    day.setHours(0, 0, 0, 0);
    const date = day.getTime();
    const id = row.current ? 'current' : row.archived ? 'archived' : row.session.parentID ? 'subagents'
      : row.favorite ? 'favorites' : searching ? 'history' : date >= today.getTime() ? 'today'
      : date >= yesterday.getTime() ? 'yesterday' : `date:${date}`;
    const group = groups.get(id) ?? { date: id.startsWith('date:') ? date : undefined, rows: [] };
    group.rows.push(row);
    groups.set(id, group);
  }
  const priority = ['current', 'favorites', 'history', 'today', 'yesterday', 'archived', 'subagents'];
  const rank = (id: string) => id.startsWith('date:') ? 4.5 : priority.indexOf(id);
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || Number(b.slice(5)) - Number(a.slice(5)))
    .flatMap(([id, group]): LibraryEntry[] => [
      { kind: 'heading', id, date: group.date },
      ...group.rows.map((row): LibraryEntry => ({ kind: 'session', id: sessionKey(row), row })),
    ]);
}
