import { useAppStore } from '@/runtime/core';
import type { PluginSessionOwnerMap } from '@/shared/contracts/plugin-session-owner';

export function usePluginSessionOwners(): PluginSessionOwnerMap {
  return useAppStore((state) => state.pluginSessionOwners);
}
