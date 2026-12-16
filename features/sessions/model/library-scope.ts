import type { useWorkspaceProjects } from '@/features/projects/index';
import type { LibrarySession } from './workspace-library';

export type LibraryScope = { server?: string; project?: string; workspace?: string; archived: boolean; subagents: boolean };
type Groups = ReturnType<typeof useWorkspaceProjects>['groups'];
export const defaultLibraryScope = (subagents: boolean): LibraryScope => ({ archived: false, subagents });

export function libraryLocations(groups: Groups) {
  return groups.flatMap((group) => group.projects.map((project) => ({
    server: group.id, serverName: group.name, root: project.path, label: project.label, checkouts: project.checkouts,
  })));
}

export function scopedLibraryRows(rows: readonly LibrarySession[], scope: LibraryScope, groups: Groups, query: string) {
  const locations = libraryLocations(groups);
  const needle = query.trim().toLocaleLowerCase();
  return rows.filter((row) => {
    if ((!scope.archived && row.archived) || (!scope.subagents && row.session.parentID)) return false;
    if (scope.server && row.connectionId !== scope.server) return false;
    const project = locations.find((entry) => entry.server === row.connectionId &&
      (entry.root === row.projectPath || entry.checkouts.some((checkout) => checkout.directory === row.projectPath)));
    if (scope.project && project?.root !== scope.project) return false;
    if (scope.workspace && row.projectPath !== scope.workspace) return false;
    const checkout = project?.checkouts.find((entry) => entry.directory === row.projectPath);
    return !needle || [row.session.title, row.preview, row.serverName, row.projectPath, project?.label, checkout?.name, checkout?.branch]
      .some((value) => value?.toLocaleLowerCase().includes(needle));
  });
}
