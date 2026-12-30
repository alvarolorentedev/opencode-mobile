import type { useWorkspaceProjects } from '@/features/projects/index';
import type { ProjectCheckout } from '@/shared/protocol/opencode/project';

export const NEW_CHAT_DRAFT = 'chat:new-chat-draft';

type Server = ReturnType<typeof useWorkspaceProjects>['groups'][number];
type Project = Server['projects'][number];
export type DraftCheckout =
  | { kind: 'existing'; directory: string; label: string; isMain: boolean }
  | { kind: 'new'; name: string };
export type DraftDestination = {
  connectionId: string;
  project?: { path: string; label: string };
  checkout?: DraftCheckout;
};

export function existingCheckout(checkout: ProjectCheckout): DraftCheckout {
  return { kind: 'existing', directory: checkout.directory, label: checkout.name, isMain: checkout.isMain };
}

export function destinationForProject(connectionId: string, project?: Project): DraftDestination {
  const main = project?.checkouts.find(({ isMain }) => isMain);
  return {
    connectionId,
    project: project && { path: project.path, label: project.label },
    checkout: main && existingCheckout(main),
  };
}

export function destinationForServer(server?: Server): DraftDestination {
  return destinationForProject(server?.id ?? '', server?.projects.length === 1 ? server.projects[0] : undefined);
}

export function resetDestinationScopedState<T extends {
  agent?: string;
  model?: { id: string; variant?: string };
  unattended?: boolean;
  context?: unknown[];
}>(current: T, change: { serverChanged: boolean; destinationChanged: boolean }): T {
  if (!change.destinationChanged) return current;
  return {
    ...current,
    ...(change.serverChanged ? { agent: undefined, model: undefined, unattended: undefined } : {}),
    context: [],
  };
}
