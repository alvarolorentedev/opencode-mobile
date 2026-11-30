import { buildMcpOAuth } from '@/shared/protocol/opencode/v2/mcp';
import type { OpencodeConnectionSettings, ScopedOpencodeClient } from '@/shared/protocol/opencode/client/types';
import { buildPromptWire, metadataForDisplay, parseQuoteComments } from '@/shared/protocol/opencode/prompt-composition';
import { buildV2Raw } from '@/shared/protocol/opencode/v2/raw';
import { buildProviderAuth } from '@/shared/protocol/opencode/v2/capabilities';
import { isInternalSyntheticNotice, isServerNoticeMetadata, toFileDetail } from '@/shared/protocol/opencode/v2/mappers';
import { syncSessionInstructions } from '@/shared/protocol/opencode/v2/shared';
import { PromptPreparationConflictError, type PromptPreparation, type PendingNotice, type PendingPrompt, type PromptInput } from '@/shared/protocol/opencode/prompt-inbox';
import type { SessionInboxInfo, SessionInboxUser } from '@opencode/client';

function toPendingPrompt(item: SessionInboxUser): PendingPrompt {
  const quotes = parseQuoteComments(item.payload.metadata);
  return {
    id: item.id,
    sessionId: item.sessionID,
    createdAt: item.time.created,
    text: quotes.length ? metadataForDisplay(item.payload.metadata, item.payload.text) : item.payload.text,
    ...(quotes.length ? { quotes } : {}),
    delivery: item.delivery,
    state: 'waiting',
    attachments: (item.payload.files ?? []).map((file) => {
      const detail = toFileDetail(file);
      return {
        uri: detail.url,
        mime: detail.mime,
        filename: detail.filename,
        ...(detail.bytes !== undefined ? { bytes: detail.bytes } : {}),
        ...(detail.width !== undefined ? { width: detail.width } : {}),
        ...(detail.height !== undefined ? { height: detail.height } : {}),
      };
    }),
  };
}

function toPendingNotice(item: SessionInboxInfo): PendingNotice | undefined {
  if (item.type === 'user') {
    if (!isServerNoticeMetadata(item.payload.metadata)) return undefined;
    return { id: item.id, sessionId: item.sessionID, createdAt: item.time.created, text: item.payload.text, kind: 'plugin' };
  }
  if (item.type !== 'synthetic') return undefined;
  const source = item.payload.metadata?.source;
  // Background shell/subagent completions reach the transcript as structured
  // notices; their model-facing wrapper must never appear as a pending notice.
  if (source === 'shell' || source === 'subagent') return undefined;
  if (isInternalSyntheticNotice({ text: item.payload.text, metadata: item.payload.metadata })) return undefined;
  return { id: item.id, sessionId: item.sessionID, createdAt: item.time.created, text: item.payload.text, ...(item.payload.description ? { description: item.payload.description } : {}) };
}

export function buildV2Client(settings: OpencodeConnectionSettings, signal?: AbortSignal, lifetimeSignal?: AbortSignal, options?: { mediaRefs?: boolean }): ScopedOpencodeClient {
  const context = buildV2Raw(settings, signal, lifetimeSignal, options);
  const { api, directory } = context;
  // Prompts and notices share one inbox read per refresh instead of two
  // concurrent list requests.
  const inboxReads = new Map<string, Promise<SessionInboxInfo[]>>();
  const readInbox = (sessionID: string) => {
    const existing = inboxReads.get(sessionID);
    if (existing) return existing;
    const read = api.session.inbox.list({ sessionID }).finally(() => inboxReads.delete(sessionID));
    inboxReads.set(sessionID, read);
    return read;
  };
  return {
    api, context, mcpOAuth: buildMcpOAuth(context), __opencode: { contract: 'v2', directory }, ...buildProviderAuth(context),
    promptInbox: {
      list: async (sessionID) => (await readInbox(sessionID)).filter((item): item is SessionInboxUser => item.type === 'user' && !isServerNoticeMetadata(item.payload.metadata)).map(toPendingPrompt),
      listNotices: async (sessionID) => (await readInbox(sessionID)).map(toPendingNotice).filter((notice): notice is PendingNotice => Boolean(notice)),
      listAll: (sessionID) => readInbox(sessionID),
      promote: async (sessionID, inboxID) => { await api.session.inbox.update({ sessionID, inboxID, delivery: 'steer' }); },
      cancel: async (sessionID, inboxID) => { await api.session.inbox.cancel({ sessionID, inboxID }); },
      prepare: async (input: PromptInput, prepared: PromptPreparation, options?: { verify?: boolean }) => {
        const { sessionID, agent, model, variant } = input;
        if (options?.verify) {
          const session = await api.session.get({ sessionID });
          if (!prepared.agent) {
            if (agent && session.agent !== agent) throw new PromptPreparationConflictError('agent');
            prepared.agent = true;
          }
          if (!prepared.model) {
            if (model) {
              const current = session.model;
              const same = current?.providerID === model.providerID && current.id === model.modelID
                && (current.variant ?? 'default') === (variant ?? 'default');
              if (!same) throw new PromptPreparationConflictError('model');
            }
            prepared.model = true;
          }
          if (!prepared.instructions) {
            await syncSessionInstructions(api, sessionID, input.system);
            prepared.instructions = true;
          }
          return;
        }
        if (!prepared.agent) {
          if (agent) await api.session.switchAgent({ sessionID, agent });
          prepared.agent = true;
        }
        if (!prepared.model) {
          if (model) await api.session.switchModel({ sessionID, model: { id: model.modelID, providerID: model.providerID, ...(variant && variant !== 'default' ? { variant } : {}) } });
          prepared.model = true;
        }
        if (!prepared.instructions) {
          await syncSessionInstructions(api, sessionID, input.system);
          prepared.instructions = true;
        }
      },
      submit: async (input: PromptInput, delivery) => {
        const { sessionID } = input;
        const typed = input.parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n\n');
        const files = input.parts.filter((part) => part.type === 'file').map((part) => ({ uri: part.url, name: part.filename || 'Attachment' }));
        const wire = buildPromptWire(typed, input.context, input.quotes);
        const promptFiles = [...files, ...wire.context.files];
        return toPendingPrompt(await api.session.prompt({
          sessionID,
          ...(input.id ? { id: input.id } : {}),
          text: wire.text,
          delivery,
          ...(promptFiles.length ? { files: promptFiles } : {}),
          ...(wire.context.agents.length ? { agents: wire.context.agents } : {}),
          ...(wire.context.skills.length ? { skills: wire.context.skills } : {}),
          ...(wire.metadata ? { metadata: wire.metadata as Record<string, import('@opencode/client').JsonValue> } : {}),
        }));
      },
    },
  };
}
