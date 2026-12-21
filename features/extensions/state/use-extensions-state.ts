import type { QueryIdentity } from '@/shared/server-data/keys';
import { useCallback, useMemo, useState } from 'react';

import { useAppCore, useAppStore } from '@/runtime/core';
import { getErrorMessage } from '@/shared/utilities/error-message';
import { createServerAdapter } from '@/shared/protocol/opencode/contracts/server-adapter';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { ExtensionAgentDraft, ExtensionAgentRow, ExtensionCommandDraft, ExtensionCommandRow, ExtensionScope, ExtensionSkillDraft, ExtensionSkillRow, ExtensionSnapshot } from '@/shared/protocol/opencode/extensions/types';
import type { McpLocalConfig, McpRemoteConfig } from '@/shared/protocol/opencode/types';
import { configurationOptions, skillsOptions } from '@/shared/server-data/catalogs';
import { extensionInspectionOptions, pluginsOptions } from '@/features/extensions/services/queries/extensions';
import { readPluginGui } from '@/features/extensions/services/plugin-gui-service';
import { isPluginGui, pluginGuiLabel } from '@/features/extensions/model/plugin-gui';
import { mcpOptions } from '@/shared/server-data/diagnostics';
import { addMcpServer, addPlugin, createSkill, extensionSnapshot, removeMcpServer, removePlugin, removeSkill, restoreConfig, updateMcpServer, updateSkill } from '@/features/extensions/services/extensions-service';
import { removeAgent, removeCommand, saveAgent, saveCommand } from '@/features/extensions/services/definitions-service';
import { useQueries, useQueryClient } from '@tanstack/react-query';

type ExtensionsInput = {
  identity: QueryIdentity;
  queryActive: boolean;
  scopeKey: string;
  client: ScopedOpencodeClient;
  isCurrentClient: (candidate: object) => boolean;
};

export function useExtensionsState({
  identity,
  queryActive: active,
  scopeKey,
  client,
  isCurrentClient,
}: ExtensionsInput) {
  const cache = useQueryClient();
  const { store } = useAppCore();
  const requested = useAppStore((state) => state.workspaceUi[scopeKey]?.extensionsRequested ?? false);
  const busy = useAppStore((state) => state.workspaceUi[scopeKey]?.extensionMutation?.name);
  const error = useAppStore((state) => state.workspaceUi[scopeKey]?.extensionError);
  const selectedPluginId = useAppStore((state) => state.workspaceUi[scopeKey]?.selectedPluginId);
  const selectPlugin = useCallback((id?: string) => store.getState().setWorkspaceUi(scopeKey, { selectedPluginId: id }), [scopeKey, store]);
  const subscribed = active && requested;
  const [configuration] = useQueries({ queries: [configurationOptions(identity, client)].filter(() => subscribed) });
  const [skills] = useQueries({ queries: [skillsOptions(identity, client)].filter(() => subscribed) });
  // Keep the GUI plugin list observed while the workspace is active. It decides
  // whether the chat header shows the plugin button; a one-shot fetch that lands
  // before the server finishes booting a location would otherwise stay cached and
  // hide the button until the app restarts. Being observed also lets the existing
  // plugin/config/command event invalidations refresh it.
  const [plugins] = useQueries({ queries: [{ ...pluginsOptions(identity, client), enabled: active }] });
  const [mcp] = useQueries({ queries: [mcpOptions(identity, client)].filter(() => subscribed) });
  const [inspection] = useQueries({ queries: [extensionInspectionOptions(identity, client)].filter(() => subscribed) });
  const retryPlugins = plugins?.refetch;
  const pluginsResolved = Boolean(active && client.__opencode.contract === 'v2' && isCurrentClient(client) && plugins?.isSuccess && !plugins?.isFetching);
  const inspectionData = inspection?.data;
  const snapshot = useMemo(() => configuration?.data?.entries && skills?.data?.details && inspectionData
    ? extensionSnapshot({ entries: configuration?.data?.entries, skills: skills?.data?.details, plugins: plugins?.data ?? [], mcpStatuses: mcp?.data ?? {} }, inspectionData)
    : undefined, [configuration?.data, skills?.data, plugins?.data, mcp?.data, inspectionData]);
  const guiPlugins = useMemo(() => (plugins?.data ?? []).filter(isPluginGui).map((plugin) => ({
    id: plugin.id,
    label: pluginGuiLabel(plugin),
    version: plugin.source.type === 'package' ? plugin.source.version : undefined,
    source: plugin.source,
  })), [plugins?.data]);
  const refresh = useCallback(async () => {
    if (client.__opencode.contract !== 'v2' || !isCurrentClient(client) || !active) return;
    store.getState().setWorkspaceUi(scopeKey, { extensionsRequested: true });
    await Promise.all([
      cache.fetchQuery({ ...configurationOptions(identity, client), staleTime: 0 }),
      cache.fetchQuery({ ...skillsOptions(identity, client), staleTime: 0 }),
      cache.fetchQuery({ ...pluginsOptions(identity, client), staleTime: 0 }),
      cache.fetchQuery(mcpOptions(identity, client)),
    ]);
    await cache.fetchQuery(extensionInspectionOptions(identity, client));
  }, [active, cache, client, identity, isCurrentClient, scopeKey, store]);
  const run = useCallback(async (key: string, action: (current: ExtensionSnapshot) => Promise<void>, options?: { snapshot?: boolean }) => {
    if (store.getState().workspaceUi[scopeKey]?.extensionMutation) throw new Error('Another extension change is already in progress.');
    const current = snapshot;
    if (options?.snapshot !== false && (!current || !isCurrentClient(client))) throw new Error('Refresh extensions before making a change.');
    if (!isCurrentClient(client)) throw new Error('Refresh extensions before making a change.');
    const mutation = { name: key };
    store.getState().setWorkspaceUi(scopeKey, { extensionMutation: mutation, extensionError: undefined });
    try {
      await cache.cancelQueries({ queryKey: ['opencode', identity.connectionId] });
      if (!isCurrentClient(client)) throw new Error('Refresh extensions before making a change.');
      await action(current as ExtensionSnapshot);
      if (!isCurrentClient(client)) return;
      await cache.invalidateQueries({ predicate: (query) => query.queryKey[0] === 'opencode' && query.queryKey[1] === identity.connectionId
        && ['capabilities', 'configuration', 'agents', 'skills', 'references', 'commands', 'plugins', 'mcp', 'extension-inspection'].includes(String(query.queryKey[7])) });
    } catch (failure) {
      if (isCurrentClient(client) && store.getState().workspaceUi[scopeKey]?.extensionMutation === mutation) {
        store.getState().setWorkspaceUi(scopeKey, { extensionError: getErrorMessage(failure) });
      }
      throw failure;
    } finally {
      if (store.getState().workspaceUi[scopeKey]?.extensionMutation === mutation) {
        store.getState().setWorkspaceUi(scopeKey, { extensionMutation: undefined });
      }
    }
  }, [cache, client, identity, isCurrentClient, scopeKey, snapshot, store]);

  const [checkingPlugins, setCheckingPlugins] = useState(false);
  const [pluginUpdateError, setPluginUpdateError] = useState<string>();
  const [pluginOutcome, setPluginOutcome] = useState<{ kind: 'checked'; outdated: number } | { kind: 'updated' }>();

  const checkPluginUpdates = useCallback(async () => {
    if (client.__opencode.contract !== 'v2' || !active || !isCurrentClient(client) || checkingPlugins) return;
    setCheckingPlugins(true);
    setPluginUpdateError(undefined);
    setPluginOutcome(undefined);
    try {
      const checked = await createServerAdapter(client).extensions.checkPlugins();
      if (!isCurrentClient(client)) return;
      // The check response is the refreshed inventory for this connection; keep
      // the existing plugins query as the single owner.
      cache.setQueryData(pluginsOptions(identity, client).queryKey, checked);
      setPluginOutcome({ kind: 'checked', outdated: checked.filter((plugin) => plugin.source.type === 'package' && plugin.source.outdated).length });
    } catch (failure) {
      if (isCurrentClient(client)) setPluginUpdateError(getErrorMessage(failure));
    } finally {
      if (isCurrentClient(client)) setCheckingPlugins(false);
    }
  }, [active, cache, checkingPlugins, client, identity, isCurrentClient]);

  const updatePluginPackages = useCallback(async (targets: string[]) => {
    if (!targets.length) return;
    setPluginUpdateError(undefined);
    setPluginOutcome(undefined);
    try {
      await run('update-plugins', async () => {
        await createServerAdapter(client).extensions.updatePlugins(targets);
      }, { snapshot: false });
      setPluginOutcome({ kind: 'updated' });
    } catch (failure) {
      setPluginUpdateError(getErrorMessage(failure));
      throw failure;
    }
  }, [client, run]);

  const extensions = useMemo(() => ({
    snapshot,
    isRefreshing: Boolean(inspection?.isFetching || configuration?.isFetching || skills?.isFetching || plugins?.isFetching),
    busy,
    error: error ?? inspection?.error?.message ?? configuration?.error?.message,
    refresh,
    addMcp: (scope: ExtensionScope, name: string, config: McpLocalConfig | McpRemoteConfig) =>
      run('add-mcp', (current) => addMcpServer(client, current, scope, name, config)),
    updateMcp: (scope: ExtensionScope, name: string, config: McpLocalConfig | McpRemoteConfig) =>
      run('update-mcp', (current) => updateMcpServer(client, current, scope, name, config)),
    removeMcp: (scope: ExtensionScope, name: string) =>
      run('remove-mcp', (current) => removeMcpServer(client, current, scope, name)),
    addPlugin: (scope: ExtensionScope, target: string) =>
      run('add-plugin', (current) => addPlugin(client, current, scope, target)),
    removePlugin: (scope: ExtensionScope, target: string) =>
      run('remove-plugin', (current) => removePlugin(client, current, scope, target)),
    pluginUpdates: {
      checking: checkingPlugins,
      error: pluginUpdateError,
      ...(pluginOutcome ? { outcome: pluginOutcome } : {}),
      check: checkPluginUpdates,
      update: updatePluginPackages,
    },
    pluginGui: {
      scopeIdentity: JSON.stringify([identity, scopeKey]),
      plugins: guiPlugins,
      resolved: pluginsResolved,
      loading: Boolean(plugins?.isFetching),
      error: plugins?.error?.message,
      retry: async () => { await retryPlugins?.(); },
      selectedPluginId,
      selectPlugin,
      load: async () => {
        if (client.__opencode.contract !== 'v2') return;
        // Subscribe even before the workspace is active: the launcher mounts
        // once, and the query must exist when the connection becomes current.
        store.getState().setWorkspaceUi(scopeKey, { extensionsRequested: true });
        if (!isCurrentClient(client) || !active) return;
        // Force a fresh list so a pre-install cached result cannot hide the
        // button for the default stale window after returning from Settings.
        await cache.fetchQuery({ ...pluginsOptions(identity, client), staleTime: 0 });
      },
      read: (id: string, signal?: AbortSignal, options?: import('@/features/extensions/model/plugin-gui').PluginGuiReadOptions) => {
        if (client.__opencode.contract !== 'v2' || !isCurrentClient(client)) {
          return Promise.reject(new Error('Plugin GUIs require OpenCode 2.'));
        }
        return readPluginGui(client, id, signal, options);
      },
      rpc: async (request: { rpcID: string; method: string; input?: unknown; directory?: string }) => {
        if (client.__opencode.contract !== 'v2' || !isCurrentClient(client) || !client.api?.rpc) {
          throw new Error('Plugin RPC requires OpenCode 2.');
        }
        const result = await client.api.rpc.call({
          rpcID: request.rpcID,
          method: request.method,
          input: request.input as never,
          location: { directory: request.directory ?? client.__opencode.directory },
        });
        return result.output;
      },
      sessionGet: async (request: { sessionID: string }) => {
        if (client.__opencode.contract !== 'v2' || !isCurrentClient(client) || !client.api) {
          throw new Error('Plugin session reads require OpenCode 2.');
        }
        return client.api.session.get({ sessionID: request.sessionID });
      },
    },
    saveCommand: (scope: ExtensionScope, draft: ExtensionCommandDraft, previous?: ExtensionCommandRow) =>
      run('save-command', (current) => saveCommand(client, current, scope, draft, previous)),
    removeCommand: (scope: ExtensionScope, row: ExtensionCommandRow) =>
      run('remove-command', (current) => removeCommand(client, current, scope, row)),
    saveAgent: (scope: ExtensionScope, draft: ExtensionAgentDraft, previous?: ExtensionAgentRow) =>
      run('save-agent', (current) => saveAgent(client, current, scope, draft, previous)),
    removeAgent: (scope: ExtensionScope, row: ExtensionAgentRow) =>
      run('remove-agent', (current) => removeAgent(client, current, scope, row)),
    createSkill: (scope: ExtensionScope, draft: ExtensionSkillDraft) =>
      run('create-skill', (current) => createSkill(client, current, scope, draft)),
    updateSkill: (scope: ExtensionScope, row: ExtensionSkillRow, content: string) =>
      run('update-skill', (current) => updateSkill(client, current, scope, row, content)),
    removeSkill: (scope: ExtensionScope, row: ExtensionSkillRow) =>
      run('remove-skill', (current) => removeSkill(client, current, scope, row)),
    restoreBackup: (scope: ExtensionScope) =>
      run('restore-backup', (current) => restoreConfig(client, current, scope)),
  }), [busy, checkingPlugins, client, error, guiPlugins, pluginOutcome, pluginUpdateError, selectedPluginId, selectPlugin, inspection?.isFetching, inspection?.error, configuration?.isFetching, configuration?.error, skills?.isFetching, plugins?.isFetching, pluginsResolved, plugins?.error?.message, retryPlugins, active, cache, checkPluginUpdates, identity, isCurrentClient, refresh, run, scopeKey, snapshot, store, updatePluginPackages]);

  return { extensions };
}
