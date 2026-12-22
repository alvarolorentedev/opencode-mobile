import { compareStrings } from '@/shared/utilities/compare-labels';

export type PluginSessionOwner = {
  pluginId: string;
  connectionId: string;
  sessionId: string;
  badge?: string;
  hideFromList?: boolean;
  icon?: string;
  updatedAt: number;
};

export type PluginSessionOwnerSpec = {
  badge?: string;
  hideFromList?: boolean;
  icon?: string;
};

export type PluginSessionOwnerMap = Record<string, Record<string, PluginSessionOwner>>;

export function pluginSessionOwnerKey(connectionId: string, sessionId: string) {
  return `${connectionId}\u0000${sessionId}`;
}

export function mergePluginSessionOwners(owners?: Record<string, PluginSessionOwner>) {
  const list = Object.values(owners ?? {}).sort((left, right) => left.updatedAt - right.updatedAt || compareStrings(left.pluginId, right.pluginId));
  const badges = [...new Set(list.map((owner) => owner.badge?.trim()).filter((value): value is string => Boolean(value)))];
  return {
    badges,
    hideFromList: list.some((owner) => owner.hideFromList === true),
    icon: list.map((owner) => owner.icon).find((value): value is string => Boolean(value)),
  };
}
