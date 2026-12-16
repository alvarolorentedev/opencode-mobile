import { sessionKey } from '@/shared/contracts/workspace';
import type { LibrarySession } from './workspace-library';

export type LibraryEntry = { kind: 'heading'; id: string; date?: number } | { kind: 'session'; id: string; row: LibrarySession };

export function librarySections(rows: readonly LibrarySession[], now: number): LibraryEntry[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const groups = new Map<string, { date?: number; rows: LibrarySession[] }>();
  for (const row of rows) {
    const time = row.archived ? row.session.time.archived ?? row.session.time.updated : row.session.time.updated;
    const day = new Date(time);
    day.setHours(0, 0, 0, 0);
    const date = day.getTime();
    const id = row.current ? 'current' : row.favorite ? 'favorites' : date >= today.getTime() ? 'today'
      : date >= yesterday.getTime() ? 'yesterday' : `date:${date}`;
    const group = groups.get(id) ?? { date: id.startsWith('date:') ? date : undefined, rows: [] };
    group.rows.push(row);
    groups.set(id, group);
  }
  const priority = ['current', 'favorites', 'today', 'yesterday'];
  return [...groups.entries()].sort(([a], [b]) => {
    const ai = priority.indexOf(a), bi = priority.indexOf(b);
    if (ai >= 0 || bi >= 0) return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    return Number(b.slice(5)) - Number(a.slice(5));
  }).flatMap(([id, group]): LibraryEntry[] => [
    { kind: 'heading', id, date: group.date },
    ...group.rows.map((row): LibraryEntry => ({ kind: 'session', id: sessionKey(row), row })),
  ]);
}
