import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { useAppStore, useCachedProjectTranscripts, useConnectedProjectScopes } from '@/runtime/core';
import type { WorkspaceCatalog } from '@/shared/contracts/workspace';
import type { Session } from '@/shared/protocol/opencode/types';

import { archivedLibrarySessions, librarySessions } from '../model/workspace-library';
import { getSessionPreviewById } from '../model/selectors';
import { archivedSessionsOptions, projectSessionsOptions } from '../services/queries';

function readLists(results: readonly { data?: Session[] }[]) {
  return results.map(({ data }) => data);
}

const NONE: never[] = [];

export function useLibrarySessions(catalogs: Record<string, WorkspaceCatalog>, { visible = true, includePreviews = true } = {}) {
  const { connections, lifecycles, servers } = useConnectedProjectScopes(visible);
  const sources = useMemo(() => servers.flatMap(({ projects }) => projects), [servers]);
  const sessions = useQueries({ queries: sources.map(({ identity, client }) => projectSessionsOptions(identity, client)), combine: readLists });
  const currentIds = useAppStore(useShallow(({ selection }) => sources.map(({ scopeKey }) => selection[scopeKey]?.currentSessionId)));
  const heldTranscripts = useCachedProjectTranscripts(includePreviews ? sources : NONE);
  const previews = useMemo(() => heldTranscripts.map(getSessionPreviewById), [heldTranscripts]);
  const focus = useAppStore((state) => visible ? state.registry.focus : undefined);
  const favoriteSessions = useAppStore((state) => visible ? state.shell.favoriteSessions : undefined);
  return useMemo(() => {
    if (!favoriteSessions) return [];
    const projects = sources.map(({ identity, directory }, index) => ({
      connectionId: identity.connectionId, projectPath: directory || undefined, sessions: sessions[index] ?? [],
      currentSessionId: currentIds[index], previews: previews[index],
    }));
    return librarySessions(connections, projects, lifecycles, catalogs, favoriteSessions, focus);
  }, [catalogs, connections, currentIds, favoriteSessions, focus, lifecycles, previews, sessions, sources]);
}

// Demand-driven archived rows. The archived queries stay disabled until the
// Chat Library shows them; active startup/polling never reads them.
export function useArchivedLibrarySessions({ visible = true } = {}) {
  const { connections, lifecycles, servers } = useConnectedProjectScopes(visible);
  const archived = useQueries({
    queries: servers.map(({ identity, client }) => ({ ...archivedSessionsOptions(identity, client), enabled: visible })),
  });
  const favoriteSessions = useAppStore((state) => visible ? state.shell.favoriteSessions : undefined);
  const sessions = useMemo(() => {
    if (!favoriteSessions) return [];
    const catalogs: Record<string, Pick<WorkspaceCatalog, 'sessions' | 'statuses'>> = {};
    servers.forEach(({ entry }, index) => {
      catalogs[entry.id] = {
        sessions: archived[index]?.data ?? [],
        statuses: {},
      };
    });
    return archivedLibrarySessions(connections, catalogs, lifecycles, favoriteSessions);
  }, [archived, connections, favoriteSessions, lifecycles, servers]);
  const refresh = useMemo(() => async () => {
    await Promise.all(archived.map((query) => query.refetch().catch(() => undefined)));
  }, [archived]);
  return { sessions, refresh, loading: archived.some((query) => query.isLoading), error: archived.some((query) => query.isError) };
}
