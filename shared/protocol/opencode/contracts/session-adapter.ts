import type { JsonValue, SessionInfo } from '@opencode/client';

import { compareLabels } from '@/shared/utilities/compare-labels';
import type { ScopedOpencodeClient } from '@/shared/protocol/opencode/client';
import { isChatResponseTooLarge } from '@/shared/protocol/opencode/client/chat-response';
import { toFileDiffs } from '@/shared/protocol/opencode/diff';
import type { NativeOpencodeApi } from '@/shared/protocol/opencode/client/types';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import { coalesceRead } from '@/shared/protocol/opencode/in-flight';
import { toProjectView, toSessionView } from '@/shared/protocol/opencode/v2-mappers';
import { toMessageRecord } from '@/shared/protocol/opencode/v2/mappers';
import type { Command, FileDiff, Project, Session, SessionStatus, Todo } from '@/shared/protocol/opencode/types';
import * as v1 from '@/shared/protocol/opencode/compat/v1/session';
import { listWorktrees as listV1Worktrees } from '@/shared/protocol/opencode/compat/v1/project';
import type { CommandOptions } from '@/shared/protocol/opencode/prompt-inbox';
import { prepareAttachment } from '@/shared/protocol/opencode/attachment';
import { resolvePromptContext } from '@/shared/protocol/opencode/prompt-context';

export type ResolvedProjectLocation = Project & { directory?: string };
export type SessionMessagePage = { records: SessionMessageRecord[]; hasMore: boolean; nextBefore?: string };
export type CreateSessionInput = {
  id?: string;
  title?: string;
  agent?: string;
  model?: NonNullable<Session['model']>;
  permissions?: NonNullable<Session['permissions']>;
  metadata?: Record<string, unknown>;
};
export const TRANSCRIPT_PAGE_LIMIT = 20;
export const LATEST_MESSAGE_LIMIT = 3;
// The native message.list query validates `limit` as 1..200 and rejects larger
// pages with a 400, so every transcript read must stay inside that bound.
export const MAX_MESSAGE_PAGE_LIMIT = 200;

export type PromptInput = Parameters<NonNullable<ScopedOpencodeClient['compatibility']>['session']['promptAsync']>[0];

export type SessionAdapter = {
  submitPrompt: (input: PromptInput) => Promise<void>;
  catalogProjects: (options?: { archived?: boolean }) => Promise<Project[]>;
  catalogLocation: () => Promise<{ currentProjectPath: string; serverRootPath: string; project: Project }>;
  combineCatalog: (projects: Project[], location: { currentProjectPath: string; serverRootPath: string; project: Project }) => { currentProjectPath: string; serverRootPath: string; serverProjects: Project[] };
  resolveProjectLocation: () => Promise<ResolvedProjectLocation>;
  isKnownProjectLocation: () => Promise<boolean>;
  isAvailableProjectDirectory: (knownProjects: Project[]) => Promise<boolean>;
  activeStatuses: () => Promise<Record<string, SessionStatus> | undefined>;
  list: () => Promise<{ sessions: Session[]; statuses: Record<string, SessionStatus>; complete: boolean }>;
  listArchived: () => Promise<Session[]>;
  setArchived: (sessionId: string, archived: boolean) => Promise<Session>;
  move: (sessionId: string, directory: string) => Promise<void>;
  messages: (sessionId: string, options?: { limit?: number; before?: string; fresh?: boolean }) => Promise<SessionMessagePage>;
  diff: (sessionId: string, messageId?: string, messages?: SessionMessageRecord[]) => Promise<FileDiff[]>;
  todos: (sessionId: string) => Promise<Todo[]>;
  create: (input?: CreateSessionInput) => Promise<Session>;
  remove: (sessionId: string) => Promise<unknown>;
  updateTitle: (sessionId: string, title: string) => Promise<unknown>;
  fork: (sessionId: string, messageId?: string) => Promise<Session>;
  revert: (sessionId: string, messageId: string, partId?: string) => Promise<unknown>;
  unrevert: (sessionId: string) => Promise<unknown>;
  interrupt: (sessionId: string) => Promise<unknown>;
  waitForIdle: (sessionId: string) => Promise<unknown>;
  commands: () => Promise<Command[]>;
  executeCommand: (sessionId: string, command: string, args: string, options?: CommandOptions) => Promise<unknown>;
  executeShell: (sessionId: string, command: string) => Promise<unknown>;
  compact: (sessionId: string) => Promise<unknown>;
  generate: (sessionId: string, prompt: string) => Promise<string>;
};

async function listV2SessionPages(
  api: NativeOpencodeApi,
  filter: { directory?: string; archived?: boolean; parentID?: string | null } = {},
): Promise<{ records: SessionInfo[]; complete: boolean }> {
  const { directory, archived, parentID } = filter;
  const scope = {
    ...(directory ? { directory } : {}),
    ...(archived !== undefined ? { archived } : {}),
    ...(parentID !== undefined ? { parentID } : {}),
  };
  const records: SessionInfo[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  const cursors = new Set<string>();
  for (;;) {
    const response = await api.session.list(cursor ? { ...scope, cursor } : scope);
    if (!Array.isArray(response?.data)) throw new Error('MalformedResponse: OpenCode did not return its session list.');
    // Pages can overlap at the cursor; a page that adds nothing also stops a
    // server that ignores the cursor from looping.
    const fresh = response.data.filter((session) => !seen.has(session.id));
    if (fresh.length === 0) return { records, complete: !response.cursor?.next };
    for (const session of fresh) seen.add(session.id);
    records.push(...fresh);
    const next = response.cursor?.next;
    if (!next) return { records, complete: true };
    // A repeated cursor means the page walk did not reach the end.
    if (cursors.has(next)) return { records, complete: false };
    cursors.add(next);
    cursor = next;
  }
}

function isMissingLocationError(error: unknown) {
  let current = error;
  const seen = new Set<unknown>();
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const record = current as { _tag?: unknown; cause?: unknown };
    if (record._tag === 'LocationNotFoundError') return true;
    current = record.cause;
  }
  return false;
}

export function createSessionAdapter(client: ScopedOpencodeClient): SessionAdapter {
  const compatibility = client.compatibility;
  const directory = client.__opencode.directory;

  const resolveProjectLocation = async (): Promise<ResolvedProjectLocation> => {
    if (compatibility) return v1.resolveProjectLocation(compatibility);
    const location = await client.api!.location.get({ location: { directory } });
    return { id: location.project.id, worktree: location.project.canonical, directory: location.project.directory, time: { created: 0 } };
  };

  const isKnownProjectLocation = async () => {
    if (!directory) return false;
    try {
      const resolved = await resolveProjectLocation();
      if (resolved.directory === directory) return true;
      if (compatibility) {
        const entries = await listV1Worktrees(compatibility);
        return entries.some((entry) => entry.directory === directory);
      }
      return false;
    } catch (error) {
      // Only an explicit "not found" proves absence. A failed request must
      // leave the remembered project pending so it can be tried again.
      if (isMissingLocationError(error)) return false;
      throw error;
    }
  };

  const isAvailableProjectDirectory = async (knownProjects: Project[]) => {
    if (!directory) return false;
    try {
      const resolved = await resolveProjectLocation();
      if (resolved.directory === directory
        || resolved.worktree === directory
        || knownProjects.some((project) => project.id === resolved.id)) {
        return true;
      }
      if (compatibility) {
        const entries = await listV1Worktrees(compatibility);
        return entries.some((entry) => entry.directory === directory);
      }
      return false;
    } catch {
      return false;
    }
  };

  const messages = (sessionId: string, options: { limit?: number; before?: string; fresh?: boolean } = {}) => {
    const before = options.before;
    const limit = Math.min(options.limit ?? TRANSCRIPT_PAGE_LIMIT, MAX_MESSAGE_PAGE_LIMIT);
    const read = async (): Promise<SessionMessagePage> => {
      if (compatibility) return v1.getSessionMessages(compatibility, sessionId, { limit, before, fresh: options.fresh });
      const list = (size: number) => client.api!.message.list(before
        ? { sessionID: sessionId, limit: size, cursor: before }
        : { sessionID: sessionId, limit: size, order: 'desc' });
      let size = limit;
      let page;
      for (;;) {
        try {
          page = await list(size);
          break;
        } catch (error) {
          if (!isChatResponseTooLarge(error) || size <= 1) throw error;
          size = Math.max(1, Math.min(TRANSCRIPT_PAGE_LIMIT, Math.floor(size / 4)));
        }
      }
      const records = [...page.data].reverse().map((message) => toMessageRecord(message, sessionId)).filter((record): record is SessionMessageRecord => Boolean(record));
      const nextBefore = page.cursor.next && page.cursor.next !== before ? page.cursor.next : undefined;
      // Older history is possible only when the page is full. V2 returns
      // cursor.next for every non-empty page, including the last one.
      const hasMore = Boolean(nextBefore) && page.data.length >= size;
      return { records, hasMore, nextBefore: hasMore ? nextBefore : undefined };
    };
    // A rewrite must not reuse a page read before the server-side change (for
    // example a revert or compaction). Ordinary tails still coalesce.
    if (options.fresh) return read();
    return coalesceRead(client, `messages:${sessionId}:${before ?? 'newest'}:${limit}`, read);
  };

  return {
    submitPrompt: async (input) => {
      if (!compatibility) throw new Error('Prompt admission is unavailable.');
      await compatibility.session.promptAsync(input);
    },
    catalogProjects: async (options) => {
      if (compatibility) return options?.archived ? [] : v1.catalogProjects(compatibility);
      // The native default is archived:false; only the archived view passes
      // the filter so older V2 servers keep their normal project list.
      const projects = await client.api!.project.list(options?.archived ? { archived: true } : undefined);
      if (!Array.isArray(projects)) throw new Error('MalformedResponse: OpenCode did not return its project catalog.');
      const views = projects.map(toProjectView);
      return options?.archived ? views.filter((project) => Boolean(project.time.archived)) : views;
    },
    catalogLocation: async () => {
      if (compatibility) return v1.catalogLocation(compatibility);
      const location = await client.api!.location.get(directory ? { location: { directory } } : undefined);
      if (!location?.project?.id || !location.directory) throw new Error('MalformedResponse: OpenCode did not return its project location.');
      return { currentProjectPath: location.directory, serverRootPath: location.directory, project: { id: location.project.id, worktree: location.project.canonical, time: { created: 0 } } };
    },
    combineCatalog: (projects, location) => {
      const seed: [string, Project][] = !compatibility && projects.some((project) => project.id === location.project.id) ? [] : [[location.project.worktree, location.project]];
      const entries = new Map<string, Project>([...seed, ...projects.map((project): [string, Project] => [project.worktree, project])]);
      const serverProjects = [...entries.values()].sort(compatibility
        ? (left, right) => (right.time.initialized || right.time.created) - (left.time.initialized || left.time.created)
        : (left, right) => compareLabels(left.worktree, right.worktree));
      return { currentProjectPath: location.currentProjectPath, serverRootPath: location.serverRootPath, serverProjects };
    },
    resolveProjectLocation,
    isKnownProjectLocation,
    isAvailableProjectDirectory,
    activeStatuses: async () => {
      if (compatibility) return undefined;
      const active = await client.api!.session.active();
      return active && typeof active === 'object' ? active as unknown as Record<string, SessionStatus> : undefined;
    },
    list: () => coalesceRead(client, 'sessions', async () => {
      if (compatibility) {
        const result = await v1.listSessions(compatibility);
        return { ...result, complete: true };
      }
      const [page, active] = await Promise.all([
        listV2SessionPages(client.api!, { ...(directory ? { directory } : {}), archived: false }),
        client.api!.session.active(),
      ]);
      if (active == null) throw new Error('OpenCode did not return active sessions.');
      const sessions = page.records.map(toSessionView).filter((session) => !session.time.archived).sort((a, b) => b.time.updated - a.time.updated);
      const statuses: Record<string, SessionStatus> = {};
      for (const session of page.records) statuses[session.id] = { type: 'idle' };
      for (const id of Object.keys(active)) statuses[id] = { type: 'busy' };
      return { sessions, statuses, complete: page.complete };
    }),
    listArchived: () => coalesceRead(client, 'sessions:archived', async () => {
      if (compatibility) return [];
      const page = await listV2SessionPages(client.api!, { archived: true, parentID: null });
      return page.records.map(toSessionView).filter((session) => Boolean(session.time.archived)).sort((a, b) => (b.time.archived ?? 0) - (a.time.archived ?? 0));
    }),
    setArchived: async (sessionId, archived) => {
      if (compatibility) throw new Error('Archiving chats requires OpenCode 2.');
      await client.api!.session.update({ sessionID: sessionId, archived });
      const session = toSessionView(await client.api!.session.get({ sessionID: sessionId }));
      if (Boolean(session.time.archived) !== archived) throw new Error('This server does not support archiving chats.');
      return session;
    },
    move: async (sessionId, directory) => {
      if (compatibility) throw new Error('Moving chats requires OpenCode 2.');
      await client.api!.session.move({ sessionID: sessionId, directory });
    },
    messages,
    diff: async (sessionId, messageId, records) => {
      const target = messageId ?? (records ?? (await messages(sessionId)).records).slice().reverse().find((record) => record.info.role === 'user')?.info.id;
      if (!target) return [];
      return coalesceRead(client, `diff:${sessionId}:${target}`, async () =>
        compatibility
          ? v1.getSessionDiff(compatibility, sessionId, target)
          : toFileDiffs(await client.api!.session.diff({ sessionID: sessionId, from: target })));
    },
    todos: (sessionId) => compatibility ? v1.getSessionTodos(compatibility, sessionId) : Promise.resolve([]),
    create: async (input?: CreateSessionInput) => {
      const title = input?.title;
      if (compatibility) return (await compatibility.session.create(title ? { title } : undefined)).data as Session;
      return toSessionView(await client.api!.session.create({
        ...(input?.id ? { id: input.id } : {}),
        ...(title ? { title } : {}),
        ...(input?.agent ? { agent: input.agent } : {}),
        ...(input?.model ? { model: input.model } : {}),
        ...(input?.permissions ? { permissions: input.permissions } : {}),
        ...(input?.metadata ? { metadata: input.metadata as Record<string, JsonValue> } : {}),
        ...(directory ? { location: { directory } } : {}),
      })) as unknown as Session;
    },
    remove: (sessionId) => compatibility ? v1.deleteSession(compatibility, sessionId) : client.api!.session.remove({ sessionID: sessionId }),
    updateTitle: async (sessionId, title) => {
      if (compatibility) return v1.updateSessionTitle(compatibility, sessionId, title);
      await client.api!.session.update({ sessionID: sessionId, title });
      return toSessionView(await client.api!.session.get({ sessionID: sessionId }));
    },
    fork: (sessionId, messageId) => compatibility
      ? v1.forkSession(compatibility, sessionId, messageId) as Promise<Session>
      : client.api!.session.fork({ sessionID: sessionId, ...(messageId ? { before: messageId } : {}) }).then((session) => toSessionView(session) as unknown as Session),
    revert: (sessionId, messageId, partId) => compatibility
      ? v1.revertSession(compatibility, sessionId, messageId, partId)
      : client.api!.session.revert.stage({ sessionID: sessionId, messageID: messageId, ...(partId ? { partID: partId } : {}) }),
    unrevert: (sessionId) => compatibility ? v1.unrevertSession(compatibility, sessionId) : client.api!.session.revert.clear({ sessionID: sessionId }),
    interrupt: (sessionId) => compatibility ? compatibility.session.abort({ sessionID: sessionId }) : client.api!.session.interrupt({ sessionID: sessionId }),
    // V2 acknowledges an interrupt before the execution settles, so a revert
    // staged immediately after would hit 409 Session is busy. V1 abort releases
    // its session lock synchronously and has no wait endpoint.
    waitForIdle: (sessionId) => compatibility ? Promise.resolve() : client.api!.experimental.session.wait({ sessionID: sessionId }),
    commands: () => compatibility ? v1.listCommands(compatibility) : client.api!.command.list({ location: { directory } }).then((result) => result.data),
    executeCommand: async (sessionId, command, args, options) => {
      if (compatibility) return v1.executeCommand(compatibility, sessionId, command, args, options);
      const files = await Promise.all((options?.attachments ?? []).map(prepareAttachment));
      const context = resolvePromptContext(args, options?.context);
      const commandFiles = [...files.map((file) => ({ uri: file.url, name: file.filename || 'Attachment' })), ...context.files];
      if (options?.agent) await client.api!.session.switchAgent({ sessionID: sessionId, agent: options.agent });
      await client.api!.session.command({ sessionID: sessionId, name: command, text: args,
        ...(commandFiles.length ? { files: commandFiles } : {}),
        ...(context.agents.length ? { agents: context.agents } : {}),
        ...(context.skills.length ? { skills: context.skills } : {}),
      });
    },
    executeShell: async (sessionId, command) => {
      // Shell execution is a V2-only composer surface; the UI never exposes it
      // on compatibility clients.
      await client.api!.session.shell({ sessionID: sessionId, command });
    },
    compact: async (sessionId) => {
      if (compatibility) throw new Error('Session compaction is unavailable on OpenCode v1.');
      await client.api!.session.compact({ sessionID: sessionId });
    },
    generate: async (sessionId, prompt) => {
      if (compatibility) throw new Error('Session side questions are unavailable on OpenCode v1.');
      const result = await client.api!.session.generate({ sessionID: sessionId, prompt });
      return result.text;
    },
  };
}
