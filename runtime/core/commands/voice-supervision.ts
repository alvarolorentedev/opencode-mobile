import type { CommandContext } from '@/runtime/core/commands/context';
import type { createSessionCommands } from '@/runtime/core/commands/session';
import { approvalsAccess } from '@/features/sessions/runtime';
import { describeVoiceSessionStatus, getConversationAssistantEntries, resolveVoiceSession, type VoiceSupervisionCommand, type VoiceSupervisionResult, type VoiceSupervisionTranslate } from '@/features/voice/runtime';
import type { LiveTranscriptBuffer } from '@/features/chat/runtime';
import { workspaceKey } from '@/shared/contracts/workspace';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import type { QueryIdentity } from '@/shared/server-data/keys';
import type { Session } from '@/shared/protocol/opencode/types';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import type { PromptAdmissionOutcome } from '@/shared/contracts/prompt-actions';

type Context = Pick<CommandContext, 'connections' | 'queryClient' | 'store'>;
type SessionCommands = Pick<ReturnType<typeof createSessionCommands>, 'navigation'>;

type VoiceSupervisionInput = {
  connectionId: string;
  scopeKey: string;
  projectPath: string;
  revision?: number;
  locale?: string;
  translate: VoiceSupervisionTranslate;
  command: VoiceSupervisionCommand;
  voiceTargetSessionId?: string;
};

type TranscriptView = { session: (sessionId: string, buffer: LiveTranscriptBuffer | undefined) => SessionMessageRecord[] };

const titleOf = (session: Session) => session.title?.trim() || session.id;

export function createVoiceSupervisionCommands(
  context: Context,
  sessionCommands: SessionCommands,
  transcripts: (identity: QueryIdentity, client: ScopedOpencodeClient) => TranscriptView,
) {
  const { connections, queryClient, store } = context;

  function readServer(connectionId: string) {
    const entry = store.getState().registry.connections.find((item) => item.id === connectionId);
    const manager = connections.get(connectionId);
    const published = store.getState().catalogs[connectionId];
    if (!entry?.enabled || !manager || !published || published.revision !== entry.revision || published.catalog.complete !== true) return;
    return { entry, manager, catalog: published.catalog };
  }

  function projectSource(connectionId: string, projectPath: string, revision?: number) {
    const entry = store.getState().registry.connections.find((item) => item.id === connectionId);
    const manager = connections.get(connectionId);
    if (!entry?.enabled || !manager || (revision !== undefined && entry.revision !== revision)) return;
    const access = manager.getProjectAccess(projectPath);
    const sources = manager.realtime.getProjectSources(projectPath, workspaceKey({ connectionId, projectPath }));
    if (!access?.isCurrent() || !sources?.binding || (sources.binding.revision ?? 0) !== (entry.revision ?? 0)) return;
    return { entry, manager, access, sources };
  }

  function resolve(input: VoiceSupervisionInput, name: string, localOnly = false) {
    const t = input.translate;
    const server = readServer(input.connectionId);
    if (!server) return { error: t('voiceSupervision.catalogUnavailable') } as const;
    const result = resolveVoiceSession(server.catalog.sessions, name, {
      locale: input.locale,
      ...(localOnly ? { projectPath: input.projectPath } : {}),
    });
    if (result.kind === 'missing') return { error: t('voiceSupervision.sessionMissing', { name }) } as const;
    if (result.kind === 'ambiguous') {
      const matches = result.sessions.map((session) => `${titleOf(session)} (${session.directory?.split('/').filter(Boolean).at(-1) || t('voiceSupervision.currentProject')}; ID ${session.id})`).join(', ');
      return { error: t('voiceSupervision.sessionAmbiguous', { name, matches }) } as const;
    }
    return { session: result.session, server } as const;
  }

  async function execute(input: VoiceSupervisionInput): Promise<VoiceSupervisionResult> {
    const t = input.translate;
    const server = readServer(input.connectionId);
    if (!server) return { kind: 'unavailable', text: t('voiceSupervision.catalogUnavailable') };

    if (input.command.type === 'list-active') {
      const active = server.catalog.sessions.filter((session) => !session.time?.archived)
        .flatMap((session) => {
          const label = describeVoiceSessionStatus({ status: server.catalog.statuses[session.id] });
          return label === 'working' || label === 'retrying'
            ? [t('voiceSupervision.activeItem', { session: titleOf(session), status: t(`voiceSupervision.statusLabels.${label}`) })]
            : [];
        });
      return { kind: 'response', text: active.length ? t('voiceSupervision.activeSessions', { sessions: active.join('. ') }) : t('voiceSupervision.noActiveSessions') };
    }

    if (input.command.type === 'return-to-target') {
      if (!input.voiceTargetSessionId) return { kind: 'unavailable', text: t('voiceSupervision.noVoiceTarget') };
      const target = server.catalog.sessions.find((session) => session.id === input.voiceTargetSessionId && !session.time?.archived);
      if (!target || (target.directory && target.directory !== input.projectPath)) {
        return { kind: 'unavailable', text: t('voiceSupervision.targetUnavailable') };
      }
      await sessionCommands.navigation({ connectionId: input.connectionId, projectPath: input.projectPath }, input.scopeKey, input.revision).openSession(target.id);
      return { kind: 'response', text: t('voiceSupervision.returned', { session: titleOf(target) }), switchTargetId: target.id };
    }

    if (input.command.type === 'switch') {
      const found = resolve(input, input.command.name, true);
      if ('error' in found) return { kind: 'unavailable', text: found.error ?? t('voiceSupervision.targetUnavailable') };
      const target = found.session;
      if (target.directory && target.directory !== input.projectPath) {
        return { kind: 'unavailable', text: t('voiceSupervision.switchProjectOnly', { session: titleOf(target) }) };
      }
      await sessionCommands.navigation({ connectionId: input.connectionId, projectPath: input.projectPath }, input.scopeKey, input.revision).openSession(target.id);
      return { kind: 'response', text: t('voiceSupervision.switched', { session: titleOf(target) }), switchTargetId: target.id };
    }

    const found = resolve(input, input.command.name);
    if ('error' in found) return { kind: 'unavailable', text: found.error ?? t('voiceSupervision.targetUnavailable') };
    const target = found.session;
    const projectPath = target.directory || input.projectPath;
    if (!projectPath || (target.directory !== undefined && !server.entry.projects.includes(target.directory))) {
      return { kind: 'unavailable', text: t('voiceSupervision.targetUnavailable') };
    }

    if (input.command.type === 'delegate') {
      return { kind: 'delegation', targetSessionId: target.id, targetTitle: titleOf(target) };
    }

    if (input.command.type === 'status') {
      const access = server.manager.getProjectAccess(projectPath);
      if (!access?.isCurrent()) return { kind: 'unavailable', text: t('voiceSupervision.targetUnavailable') };
      const approvals = approvalsAccess(queryClient, access.identity, access.client).read();
      const needsAttention = Boolean(approvals.permissions[target.id]?.length || approvals.questions[target.id]?.length);
      const state = describeVoiceSessionStatus({ status: server.catalog.statuses[target.id], needsAttention });
      if (state === 'idle') return { kind: 'response', text: t('voiceSupervision.sessionIdle', { session: titleOf(target) }) };
      if (state === 'needs-attention') return { kind: 'response', text: t('voiceSupervision.sessionNeedsAttention', { session: titleOf(target) }) };
      return { kind: 'response', text: t('voiceSupervision.sessionStatus', {
        session: titleOf(target), status: t(`voiceSupervision.statusLabels.${state}`),
      }) };
    }

    const bound = projectSource(input.connectionId, projectPath, server.entry.revision);
    if (!bound || !bound.sources.chat?.isCurrent()) return { kind: 'unavailable', text: t('voiceSupervision.targetUnavailable') };
    try {
      await bound.sources.refreshMessages(target.id, true);
    } catch {
      return { kind: 'unavailable', text: t('voiceSupervision.readFailed', { session: titleOf(target) }) };
    }
    const binding = bound.sources.binding;
    if (!binding) return { kind: 'unavailable', text: t('voiceSupervision.targetUnavailable') };
    const transcript = transcripts(bound.access.identity, binding.client)
      .session(target.id, store.getState().transcriptLive.get(bound.sources.workspaceKey ?? workspaceKey({ connectionId: input.connectionId, projectPath })));
    const latest = getConversationAssistantEntries({ [target.id]: transcript }, target.id).at(-1)?.entry;
    if (!latest) return { kind: 'response', text: t('voiceSupervision.noResponse', { session: titleOf(target) }) };
    return { kind: 'response', text: t('voiceSupervision.readLatest', { session: titleOf(target), response: latest.text }) };
  }

  async function sendPrompt(input: Omit<VoiceSupervisionInput, 'command' | 'voiceTargetSessionId' | 'translate'>, sessionId: string, prompt: string): Promise<PromptAdmissionOutcome> {
    const server = readServer(input.connectionId);
    if (!server) return 'not-submitted';
    const target = server.catalog.sessions.find((session) => session.id === sessionId && !session.time?.archived);
    if (!target) return 'not-submitted';
    const projectPath = target.directory || input.projectPath;
    if (!projectPath || (target.directory !== undefined && !server.entry.projects.includes(target.directory))) return 'not-submitted';
    const bound = projectSource(input.connectionId, projectPath, server.entry.revision);
    if (!bound || !bound.sources.chat?.isCurrent()) return 'not-submitted';
    return bound.sources.chat.commands.sendPromptWithOutcome(sessionId, prompt);
  }

  return { execute, sendPrompt };
}
