import { describe, expect, it, vi } from 'vitest';

import { createVoiceSupervisionCommands } from '@/runtime/core/commands/voice-supervision';
import { workspaceKey } from '@/shared/contracts/workspace';
import type { SessionMessageRecord } from '@/shared/presentation/format';
import { i18n } from '@/shared/i18n/index';
import type { VoiceSupervisionTranslate } from '@/features/voice/runtime';

vi.mock('@/features/sessions/runtime', () => ({
  approvalsAccess: () => ({ read: () => ({ permissions: {}, questions: {} }) }),
}));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageTag: 'en' }] }));

const translate = i18n.getFixedT('en', 'chat') as unknown as VoiceSupervisionTranslate;
const target = { connectionId: 'connection', scopeKey: 'workspace-key', projectPath: '/repo', revision: 3, locale: 'en', translate };

function fixture(sessions = [
  { id: 'session-backend', title: 'Backend', directory: '/repo' },
  { id: 'session-ui', title: 'Frontend', directory: '/repo' },
], records: Record<string, SessionMessageRecord[]> = {}) {
  const prompt = vi.fn(async () => 'accepted' as const);
  const client = {};
  const key = workspaceKey({ connectionId: target.connectionId, projectPath: target.projectPath });
  const sources = {
    binding: { revision: target.revision, client, workspaceKey: key },
    chat: { isCurrent: () => true, commands: { sendPromptWithOutcome: prompt } },
    refreshMessages: vi.fn(async () => []),
  };
  const access = { isCurrent: () => true, identity: { connectionId: target.connectionId }, client };
  const manager = {
    getProjectAccess: vi.fn(() => access),
    realtime: { getProjectSources: vi.fn(() => sources) },
  };
  const state = {
    registry: { connections: [{ id: target.connectionId, enabled: true, revision: target.revision, projects: ['/repo'] }] },
    catalogs: { [target.connectionId]: { revision: target.revision, catalog: {
      sessions, statuses: { 'session-backend': { type: 'busy' }, 'session-ui': { type: 'idle' } }, complete: true,
    } } },
    transcriptLive: new Map(),
  };
  const context = {
    store: { getState: () => state },
    connections: { get: () => manager },
    queryClient: { getQueryData: () => undefined },
  };
  const openSession = vi.fn(async () => undefined);
  const commands = createVoiceSupervisionCommands(context as never, {
    navigation: () => ({ openSession }),
  } as never, () => ({ session: (sessionId: string) => records[sessionId] ?? [] }));
  return { commands, prompt, sources, openSession };
}

describe('runtime voice session supervision', () => {
  it('resolves a named session and submits its unchanged instruction through chat admission', async () => {
    const { commands, prompt } = fixture();
    const resolved = await commands.execute({ ...target, command: { type: 'delegate', name: 'Backend', instruction: 'Investigate the auth test failures.' } });
    expect(resolved).toEqual({ kind: 'delegation', targetSessionId: 'session-backend', targetTitle: 'Backend' });

    const outcome = await commands.sendPrompt(target, 'session-backend', 'Investigate the auth test failures.');
    expect(outcome).toBe('accepted');
    expect(prompt).toHaveBeenCalledExactlyOnceWith('session-backend', 'Investigate the auth test failures.');
  });

  it('reports ambiguous names without providing a delegation target', async () => {
    const { commands, prompt } = fixture([
      { id: 'session-backend', title: 'Backend', directory: '/repo' },
      { id: 'session-backend-2', title: 'Backend', directory: '/repo' },
    ]);
    const result = await commands.execute({ ...target, command: { type: 'delegate', name: 'Backend', instruction: 'Run the auth tests.' } });
    expect(result.kind).toBe('unavailable');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('uses the server catalog for active and idle status reports', async () => {
    const { commands } = fixture();
    const active = await commands.execute({ ...target, command: { type: 'list-active' } });
    expect(active).toMatchObject({ kind: 'response' });
    if (active.kind === 'response') {
      expect(active.text).toContain('Backend');
      expect(active.text).not.toContain('Frontend');
    }
    const status = await commands.execute({ ...target, command: { type: 'status', name: 'Frontend' } });
    expect(status).toEqual({ kind: 'response', text: 'The Frontend session is idle. This does not confirm that its work is complete.' });
  });

  it('switches through the existing navigation command and attributes readback to its source session', async () => {
    const records: Record<string, SessionMessageRecord[]> = {
      'session-backend': [{
        info: { id: 'message-1', sessionID: 'session-backend', role: 'assistant', providerID: 'p', modelID: 'm', time: { created: 1, completed: 2 } },
        parts: [{ id: 'part-1', sessionID: 'session-backend', messageID: 'message-1', type: 'text', text: 'Auth tests are passing.' }],
      } as SessionMessageRecord],
    };
    const { commands, openSession } = fixture(undefined, records);
    const switched = await commands.execute({ ...target, command: { type: 'switch', name: 'Backend' } });
    expect(switched).toMatchObject({ kind: 'response', switchTargetId: 'session-backend' });
    expect(openSession).toHaveBeenCalledExactlyOnceWith('session-backend');

    const read = await commands.execute({ ...target, command: { type: 'read-latest', name: 'Backend' } });
    expect(read).toEqual({ kind: 'response', text: 'The Backend session says: Auth tests are passing.' });
  });
});
