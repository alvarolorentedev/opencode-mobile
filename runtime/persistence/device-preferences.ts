import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PersistOptions } from 'zustand/middleware';

import { loadOnboardingStatus, serializeOnboardingVersion } from '@/features/onboarding/runtime';
import { parseHiddenProjects, serializeHiddenProjects } from '@/features/projects/runtime';
import { parseFavoriteSessions, serializeFavoriteSessions } from '@/features/sessions/runtime';
import { parseSessionNotificationPolicies, serializeSessionNotificationPolicies } from '@/shared/preferences/session-notification-policy';
import type { AppState, ShellState } from '@/runtime/core/store';
import { normalizeTrustedControlPlaneUrl } from '@/shared/contracts/cloud-link';
import {
  MISSION_VIEW_STORAGE_KEY, CHAT_PREFERENCES_STORAGE_KEY, CONNECT_CONTROL_PLANE_STORAGE_KEY, DEVICE_PREFERENCES_VERSION_KEY,
  FAVORITE_SESSIONS_STORAGE_KEY, HIDDEN_PROJECTS_STORAGE_KEY, LAST_OPENED_SESSION_STORAGE_KEY, LAST_SESSION_BY_PROJECT_STORAGE_KEY,
  ONBOARDING_VERSION_STORAGE_KEY, PROJECTS_STORAGE_KEY, SESSION_NOTIFICATION_POLICIES_STORAGE_KEY,
} from '@/shared/storage/keys';
import { createPersistenceWriter, loadPersistedValue } from '@/shared/storage/persistence-hydration';
import { parseChatPreferences, parseLastOpenedSession, serializeLastOpenedSession } from '@/shared/storage/persisted-preferences';

type PersistedPreferences = {
  chatPreferences?: Partial<ShellState['chatPreferences']>;
} & Partial<Pick<ShellState, 'missionView' | 'favoriteSessions' | 'sessionNotificationPolicies' | 'hiddenProjects' | 'controlPlaneUrl' | 'onboardingVersion' | 'lastOpenedSession'>>;
type DeviceStorage = Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem'>;
const VERSION = 1;

export function createDevicePreferences(storage: DeviceStorage = AsyncStorage) {
  const write = createPersistenceWriter();
  let selected: PersistedPreferences | undefined;
  let written: PersistedPreferences | undefined;
  let pending = Promise.resolve();
  let writable = false;

  function partialize({ shell: { chatPreferences, controlPlaneUrl, missionView, favoriteSessions, sessionNotificationPolicies, hiddenProjects, onboardingVersion, lastOpenedSession } }: AppState) {
    if (selected?.chatPreferences === chatPreferences && selected.controlPlaneUrl === controlPlaneUrl
      && selected.missionView === missionView && selected.favoriteSessions === favoriteSessions && selected.sessionNotificationPolicies === sessionNotificationPolicies
      && selected.hiddenProjects === hiddenProjects && selected.lastOpenedSession === lastOpenedSession
      && selected.onboardingVersion === onboardingVersion) return selected;
    return selected = { chatPreferences, controlPlaneUrl, missionView, favoriteSessions, sessionNotificationPolicies, hiddenProjects, onboardingVersion, lastOpenedSession };
  }

  const options: PersistOptions<AppState, PersistedPreferences> = {
    name: DEVICE_PREFERENCES_VERSION_KEY,
    version: VERSION,
    skipHydration: true,
    partialize,
    // Keep the existing per-field records so app upgrades, downloaded
    // development builds and headless widget/diagnostics readers share a format.
    storage: {
      async getItem(name) {
        const state: PersistedPreferences = {};
        let version: number | undefined;
        try {
          const stored = await storage.getItem(name);
          version = stored === null ? 0 : Number(stored);
          if (!Number.isSafeInteger(version) || version < 0 || version > VERSION) version = undefined;
        } catch (error) {
          console.warn('Could not read the device preferences version.', error);
        }
        const source = version === undefined ? {
          getItem: (key: string) => storage.getItem(key),
          removeItem: async () => {},
        } : storage;
        async function load<T>(key: string, parse: (raw: string) => T, apply: (value: T) => void) {
          if (!await loadPersistedValue(source, key, parse, apply)) write.preserveUnread(key);
        }
        await Promise.all([
          load(MISSION_VIEW_STORAGE_KEY, parseMissionView, (value) => { state.missionView = value; }),
          load(CHAT_PREFERENCES_STORAGE_KEY, parseChatPreferences, (value) => { state.chatPreferences = value; }),
          load(CONNECT_CONTROL_PLANE_STORAGE_KEY, normalizeTrustedControlPlaneUrl, (value) => { state.controlPlaneUrl = value; }),
          load(FAVORITE_SESSIONS_STORAGE_KEY, parseFavoriteSessions, (value) => { state.favoriteSessions = value; }),
          load(SESSION_NOTIFICATION_POLICIES_STORAGE_KEY, parseSessionNotificationPolicies, (value) => { state.sessionNotificationPolicies = value; }),
          load(HIDDEN_PROJECTS_STORAGE_KEY, parseHiddenProjects, (value) => { state.hiddenProjects = value; }),
          load(LAST_OPENED_SESSION_STORAGE_KEY, parseLastOpenedSession, (value) => { state.lastOpenedSession = value; }),
          loadOnboardingStatus(source).then(({ version }) => { state.onboardingVersion = version; }),
          ...[PROJECTS_STORAGE_KEY, LAST_SESSION_BY_PROJECT_STORAGE_KEY].map((key) => source.removeItem(key)
            .catch((error) => console.warn(`Could not clear ${key}.`, error))),
        ]);
        writable = version !== undefined;
        return { version, state };
      },
      setItem(name, { state, version }) {
        if (!writable || state === written) return;
        written = state;
        const values = [
          [MISSION_VIEW_STORAGE_KEY, state.missionView && JSON.stringify(state.missionView)],
          [CHAT_PREFERENCES_STORAGE_KEY, state.chatPreferences && JSON.stringify(parseChatPreferences(JSON.stringify(state.chatPreferences)))],
          [CONNECT_CONTROL_PLANE_STORAGE_KEY, state.controlPlaneUrl || undefined],
          [FAVORITE_SESSIONS_STORAGE_KEY, state.favoriteSessions && serializeFavoriteSessions(state.favoriteSessions)],
          [SESSION_NOTIFICATION_POLICIES_STORAGE_KEY, state.sessionNotificationPolicies && serializeSessionNotificationPolicies(state.sessionNotificationPolicies)],
          [HIDDEN_PROJECTS_STORAGE_KEY, state.hiddenProjects && serializeHiddenProjects(state.hiddenProjects)],
          [LAST_OPENED_SESSION_STORAGE_KEY, state.lastOpenedSession && serializeLastOpenedSession(state.lastOpenedSession)],
          [ONBOARDING_VERSION_STORAGE_KEY, state.onboardingVersion !== undefined ? serializeOnboardingVersion(state.onboardingVersion) : undefined],
        ] as const;
        pending = Promise.all(values.map(([key, value]) => value === undefined ? undefined
          : write(key, value, () => storage.setItem(key, value)))).then(async () => {
          if (version !== undefined) await write(name, String(version), () => storage.setItem(name, String(version)));
        });
        return pending.catch((error) => {
          if (written === state) written = undefined;
          console.warn('Could not save device preferences.', error);
        });
      },
      async removeItem(name) {
        await Promise.all([name, MISSION_VIEW_STORAGE_KEY, CHAT_PREFERENCES_STORAGE_KEY, CONNECT_CONTROL_PLANE_STORAGE_KEY, FAVORITE_SESSIONS_STORAGE_KEY,
          SESSION_NOTIFICATION_POLICIES_STORAGE_KEY, HIDDEN_PROJECTS_STORAGE_KEY, LAST_OPENED_SESSION_STORAGE_KEY, ONBOARDING_VERSION_STORAGE_KEY]
          .map((key) => write(key, null, () => storage.removeItem(key))));
        written = undefined;
      },
    },
    // Version 0 is the existing unversioned collection. The owning parsers
    // normalize each field on read, and persist writes the schema marker once.
    migrate: (value) => value as PersistedPreferences,
    merge(persisted, current) {
      const { chatPreferences, lastOpenedSession, ...fields } = (persisted ?? {}) as PersistedPreferences;
      // Seed only the selection; explicit, deep-link and bootstrap markers must
      // stay in memory so a removed session cannot remain pinned.
      const selection = lastOpenedSession && !current.selection[lastOpenedSession.scopeKey]
        ? { ...current.selection, [lastOpenedSession.scopeKey]: {
            ...(lastOpenedSession.sessionId ? { currentSessionId: lastOpenedSession.sessionId } : {}),
            isBootstrappingChat: false, activeSessionsVisible: false,
          } }
        : current.selection;
      return { ...current, selection, shell: { ...current.shell, ...fields,
        ...(lastOpenedSession ? { lastOpenedSession } : {}),
        chatPreferences: { ...current.shell.chatPreferences, ...chatPreferences } } };
    },
  };

  return { options, flush: () => pending };
}

function parseMissionView(raw: string): ShellState['missionView'] {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object') return { server: '', project: '', plugins: {} };
  const record = value as Record<string, unknown>;
  const plugins = record.plugins && typeof record.plugins === 'object' && !Array.isArray(record.plugins)
    ? Object.fromEntries(Object.entries(record.plugins).filter((entry): entry is [string, string] =>
      typeof entry[1] === 'string' && Boolean(entry[1])))
    : {};
  return {
    server: typeof record.server === 'string' ? record.server : '',
    project: typeof record.project === 'string' ? record.project : '',
    plugins,
  };
}
