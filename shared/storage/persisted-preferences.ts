import { z } from 'zod';

import { ACCENT_COLORS, THEME_MODES } from '@/shared/ui/theme/appearance';
import type { OpencodeConnectionSettings } from '@/shared/protocol/opencode/client';
import { parseConnectMetadata } from '@/shared/contracts/cloud-link';
import { parseConnectionOidc } from '@/shared/contracts/connection-oidc';
import { stripServerUrlCredentials } from '@/shared/contracts/server-url';
import { normalizeWakePhrase } from '@/shared/platform/voice/wake-phrase';
import { normalizeLocalCommandModel, normalizeLocalWakePhrase } from '@/shared/platform/voice/local-wake-word/types';
import { normalizeAutoModelPreferences } from '@/shared/preferences/auto-model';
import { normalizeConversationSilenceTimeoutMs, normalizeTranscriptFontSize, OPENING_SCREENS, type ChatPreferences } from '@/shared/preferences/opencode-preferences';

const ConnectionSettingsSchema = z.object({
  serverUrl: z.string().optional(),
  username: z.string().optional(),
  directory: z.string().optional(),
  password: z.string().optional(),
  oidc: z.unknown().optional(),
  connect: z.unknown().optional(),
});

export function parseConnectionSettings(raw: string): Partial<OpencodeConnectionSettings> {
  const parsed = ConnectionSettingsSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error('Invalid connection settings.');

  const value = parsed.data;
  const settings: Partial<OpencodeConnectionSettings> = {};
  for (const key of ['serverUrl', 'username', 'directory', 'password'] as const) {
    if (value[key] !== undefined) settings[key] = value[key];
  }
  if (settings.serverUrl) settings.serverUrl = stripServerUrlCredentials(settings.serverUrl);
  if (value.oidc !== undefined) {
    const oidc = parseConnectionOidc(value.oidc);
    if (oidc) settings.oidc = oidc;
  }
  if (value.connect !== undefined) {
    const connect = parseConnectMetadata(value.connect);
    if (!connect || connect.deviceId !== settings.username?.trim()) throw new Error('Invalid Cloud Link identity.');
    settings.connect = connect;
  }
  return settings;
}

const optionalString = z.string().optional().catch(undefined);
const optionalBoolean = z.boolean().optional().catch(undefined);
const optionalNumber = (transform: (value: number) => number) => z.unknown().transform((value) => (
  typeof value === 'number' && Number.isFinite(value) ? transform(value) : undefined
));

const ChatPreferencesSchema = z.object({
  mode: optionalString,
  language: optionalString,
  openingScreen: z.enum(OPENING_SCREENS).optional().catch(undefined),
  speechLocale: optionalString,
  speechVoiceId: optionalString,
  ttsEngine: z.enum(['system', 'local']).optional().catch(undefined),
  localTtsVoiceId: optionalString,
  localTtsPackId: optionalString,
  localTtsSpeakerId: optionalNumber((value) => Math.min(999, Math.max(0, Math.trunc(value)))).optional(),
  flatTranscript: optionalBoolean,
  autoApprove: optionalBoolean,
  autoPlayAssistantReplies: optionalBoolean,
  preferOnDeviceRecognition: optionalBoolean,
  confirmVoiceCommands: optionalBoolean,
  readInterimAssistantReplies: optionalBoolean,
  workingSoundEnabled: optionalBoolean,
  includeNextActions: optionalBoolean,
  hideSubagentChats: optionalBoolean,
  showWidgetPreviews: optionalBoolean,
  enabledModelIds: z.array(z.string()).optional().catch(undefined),
  knownModelIds: z.array(z.string()).optional().catch(undefined),
  autoEnableNewModels: optionalBoolean,
  recentModelIds: z.array(z.string()).optional().catch(undefined),
  autoModel: z.unknown().transform((value) => (
    value === undefined ? undefined : normalizeAutoModelPreferences(value)
  )).optional(),
  themeMode: z.enum(THEME_MODES).optional().catch(undefined),
  accentColor: z.enum(ACCENT_COLORS).optional().catch(undefined),
  diagnosticsEnabled: optionalBoolean,
  diagnosticsLevel: z.enum(['normal', 'verbose']).optional().catch(undefined),
  remoteTelemetryEnabled: optionalBoolean,
  remoteCrashReports: optionalBoolean,
  remotePerformance: optionalBoolean,
  promptDelivery: z.enum(['steer', 'queue']).optional().catch(undefined),
  timelineDetail: z.enum(['messages', 'reasoning', 'everything']).optional().catch(undefined),
  responseScope: z.enum(['brief', 'balanced', 'detailed']).optional().catch(undefined),
  workingSoundVariant: z.enum(['soft', 'glass']).optional().catch(undefined),
  conversationWakePhrase: z.unknown().transform((value) => (
    typeof value === 'string' ? normalizeWakePhrase(value) : undefined
  )).optional(),
  conversationSilenceTimeoutMs: optionalNumber(normalizeConversationSilenceTimeoutMs).optional(),
  wakePhraseRequired: optionalBoolean,
  voiceWakeMode: z.enum(['phrase', 'local']).optional().catch(undefined),
  localWakePhrase: z.unknown().transform((value) => (
    value === undefined ? undefined : normalizeLocalWakePhrase(value)
  )).optional(),
  localCommandModel: z.unknown().transform((value) => (
    value === undefined ? undefined : normalizeLocalCommandModel(value)
  )).optional(),
  localSpeakerVerification: optionalBoolean,
  localSpeakerThreshold: optionalNumber((value) => Math.min(0.95, Math.max(0.2, value))).optional(),
  transcriptFontSize: optionalNumber(normalizeTranscriptFontSize).optional(),
  speechRate: optionalNumber((value) => Math.min(1.5, Math.max(0.5, value))).optional(),
  workingSoundVolume: optionalNumber((value) => Math.min(1, Math.max(0, value))).optional(),
});

export function parseChatPreferences(raw: string): Partial<ChatPreferences> {
  const parsed = ChatPreferencesSchema.parse(JSON.parse(raw));
  return Object.fromEntries(
    Object.entries(parsed).filter(([, value]) => value !== undefined),
  ) as Partial<ChatPreferences>;
}

export type LastOpenedSession = { scopeKey: string; sessionId?: string };

const isWorkspaceScopeKey = (value: string) => {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.length === 2 && parsed.every((item) => typeof item === 'string');
  } catch {
    return false;
  }
};

const LastOpenedSessionSchema = z.object({
  scopeKey: z.string().min(1).refine(isWorkspaceScopeKey),
  sessionId: z.string().min(1).optional(),
});

export function parseLastOpenedSession(raw: string): LastOpenedSession {
  const parsed = LastOpenedSessionSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error('Invalid last opened session.');
  return parsed.data;
}

export function serializeLastOpenedSession(value: LastOpenedSession): string {
  return JSON.stringify(value);
}
