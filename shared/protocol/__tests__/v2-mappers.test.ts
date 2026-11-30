import { getProviders, setProviderCredentialsForClient, removeProviderCredentials } from '@/features/ai/services/capabilities-service';
import { toAgentView, toConfigView, getProviderAuthMethods } from '@/shared/protocol/opencode/v2/shared';
import { describe, it, expect, vi } from 'vitest';

import { toTranscriptEntry } from '@/shared/presentation/format/transcript';
import { toModelOptionRecord, toProjectView, toSessionView } from '@/shared/protocol/opencode/v2-mappers';
import { mapSavedPermission, toMessageRecord } from '@/shared/protocol/opencode/v2/mappers';
import { buildV2Client } from '@/shared/protocol/opencode/v2-client';

const h = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock('@opencode/client', () => ({ OpenCode: { make: () => h.api } }));
vi.mock('@/shared/protocol/opencode/client/fetch', () => ({
  getServerBase: () => ({ origin: 'http://test', pathPrefix: '' }),
  getRequestHeaders: () => ({}),
  createPrefixFetch: () => () => {},
}));

describe('v2 response mappers', () => {
  it('preserves session usage fields', () => {
    const session = toSessionView({
      id: 'ses_1',
      projectID: 'project-1',
      title: 'Chat',
      agent: 'build',
      model: { id: 'sonnet', providerID: 'anthropic' },
      permissions: [{ action: 'edit', resource: '*', effect: 'ask' }],
      cost: 0.42,
      tokens: { input: 1200, output: 240, reasoning: 10, cache: { read: 800, write: 100 } },
      time: { created: 1, updated: 2, idle: 3, viewed: 2 },
    } as never);
    expect(session.model).toEqual({ id: 'sonnet', providerID: 'anthropic' });
    expect(session.agent).toBe('build');
    expect(session.permissions).toEqual([{ action: 'edit', resource: '*', effect: 'ask' }]);
    expect(session.cost).toBe(0.42);
    expect(session.tokens).toEqual({ input: 1200, output: 240, reasoning: 10, cache: { read: 800, write: 100 } });
    expect(session.title).toBe('Chat');
    expect(session.time).toEqual({ created: 1, updated: 2, idle: 3, viewed: 2 });

    const minimalSession = toSessionView({ id: 'ses_2', projectID: 'project-1', cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 0, updated: 0 } } as never);
    expect(minimalSession.title).toBe('');
    expect(minimalSession.model).toBeUndefined();
  });

  it('maps an assistant retry into a retry transcript part', () => {
    const mapped = toMessageRecord({
      id: 'msg_1',
      type: 'assistant',
      sessionID: 'ses_1',
      time: { created: 1 },
      content: [],
      retry: { attempt: 3, at: 99, error: { type: 'SessionError', message: 'The provider response ended unexpectedly.' } },
    } as never, 'ses_1');
    const retryPart = mapped?.parts.find((part) => part.type === 'retry');
    expect(retryPart).toMatchObject({
      attempt: 3,
      error: { name: 'SessionError', data: { message: 'The provider response ended unexpectedly.' } },
    });
  });

  it('maps a compaction record and its usage into a transcript detail', () => {
    const completed = toMessageRecord({
      id: 'msg_compact',
      type: 'compaction',
      sessionID: 'ses_1',
      time: { created: 10 },
      status: 'completed',
      reason: 'auto',
      tokens: { input: 97_300, output: 858, reasoning: 0, cache: { read: 0, write: 0 } },
    } as never, 'ses_1');
    expect(toTranscriptEntry(completed!).details).toEqual([{
      id: 'msg_compact-0',
      kind: 'compaction',
      status: 'completed',
      inputTokens: 97_300,
      outputTokens: 858,
    }]);

    const running = toMessageRecord({
      id: 'msg_running',
      type: 'compaction',
      sessionID: 'ses_1',
      time: { created: 11 },
      status: 'running',
      reason: 'manual',
    } as never, 'ses_1');
    expect(toTranscriptEntry(running!).details).toEqual([{
      id: 'msg_running-0',
      kind: 'compaction',
      status: 'running',
    }]);
  });

  it('keeps the reasoning variant recorded on an assistant reply', () => {
    const mapped = toMessageRecord({
      id: 'msg_variant',
      type: 'assistant',
      sessionID: 'ses_1',
      time: { created: 1 },
      model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free', variant: 'max' },
      content: [{ type: 'text', text: 'done' }],
    } as never, 'ses_1');

    expect(mapped?.info).toMatchObject({ providerID: 'opencode', modelID: 'deepseek-v4.1-flash-free', variant: 'max' });
    expect(toTranscriptEntry(mapped!).model).toEqual({ providerID: 'opencode', modelID: 'deepseek-v4.1-flash-free', variant: 'max' });
  });

  it('keeps an optional assistant completion timestamp without fabricating one', () => {
    const completed = toMessageRecord({
      id: 'msg_done', type: 'assistant', sessionID: 'ses_1', time: { created: 1, completed: 2 }, content: [],
    } as never, 'ses_1');
    const running = toMessageRecord({
      id: 'msg_running', type: 'assistant', sessionID: 'ses_1', time: { created: 1 }, content: [],
    } as never, 'ses_1');
    expect(completed?.info.time).toEqual({ created: 1, completed: 2 });
    expect(running?.info.time).toEqual({ created: 1 });
  });

  it('maps a synthetic server notice as displayable text without model output', () => {
    const mapped = toMessageRecord({
      id: 'msg_synthetic',
      type: 'synthetic',
      sessionID: 'ses_1',
      time: { created: 1 },
      text: 'No workflows found in .opencode/workflows.',
    } as never, 'ses_1');

    expect(mapped?.info).toMatchObject({ role: 'assistant', providerID: '', modelID: '', synthetic: true });
    expect(mapped?.parts).toEqual([{
      id: 'msg_synthetic-text-0', sessionID: 'ses_1', messageID: 'msg_synthetic', type: 'text',
      text: 'No workflows found in .opencode/workflows.',
    }]);
    expect(toTranscriptEntry(mapped!)).toMatchObject({
      role: 'assistant', notice: true, text: 'No workflows found in .opencode/workflows.',
    });
  });

  it('normalizes background shell and subagent notices without their model markup', () => {
    const shell = toMessageRecord({
      id: 'msg_shell_notice',
      type: 'synthetic',
      sessionID: 'ses_1',
      time: { created: 1 },
      description: 'pnpm build',
      text: '<shell id="sh_1" state="error" command="pnpm build">Build failed</shell>',
      metadata: { source: 'shell', shellID: 'sh_1', state: 'error', exit: 1 },
    } as never, 'ses_1');
    const shellEntry = toTranscriptEntry(shell!);
    expect(shellEntry.text).toBe('');
    expect(shellEntry.details[0]).toMatchObject({
      kind: 'tool', tool: 'shell', command: 'pnpm build', body: 'Build failed', status: 'error',
      shellID: 'sh_1', notice: true,
    });

    const subagent = toMessageRecord({
      id: 'msg_subagent_notice',
      type: 'synthetic',
      sessionID: 'ses_1',
      time: { created: 2 },
      description: 'Audit chat rendering',
      text: '<subagent sessionID="ses_child" state="completed" description="Audit chat rendering">All good</subagent>',
      metadata: { source: 'subagent', childID: 'ses_child', agent: 'explore', state: 'completed' },
    } as never, 'ses_1');
    const subagentEntry = toTranscriptEntry(subagent!);
    expect(subagentEntry.text).toBe('');
    expect(subagentEntry.details[0]).toMatchObject({
      kind: 'subagent', sessionID: 'ses_child', agent: 'explore',
      description: 'Audit chat rendering', status: 'completed', notice: true,
    });
  });

  it('maps a subagent call into a chip detail and a shell record with its shell id', () => {
    const call = toMessageRecord({
      id: 'msg_call',
      type: 'assistant',
      sessionID: 'ses_1',
      time: { created: 1 },
      model: { providerID: 'provider', id: 'model' },
      content: [{
        type: 'tool',
        id: 'call_1',
        name: 'subagent',
        state: {
          status: 'completed',
          input: { agent: 'explore', description: 'Audit chat rendering' },
          content: [{ type: 'text', text: 'running subagent' }],
          metadata: { sessionID: 'ses_child', status: 'running' },
        },
        time: { created: 1, completed: 2 },
      }],
    } as never, 'ses_1');
    expect(toTranscriptEntry(call!).details[0]).toMatchObject({
      kind: 'subagent', sessionID: 'ses_child', agent: 'explore', description: 'Audit chat rendering', status: 'running',
    });

    const shell = toMessageRecord({
      id: 'msg_shell',
      type: 'shell',
      sessionID: 'ses_1',
      time: { created: 3, completed: 4 },
      shellID: 'sh_1',
      command: 'git status',
      status: 'exited',
      exit: 0,
      output: { output: 'clean', cursor: 5, size: 5, truncated: false },
    } as never, 'ses_1');
    expect(toTranscriptEntry(shell!).details[0]).toMatchObject({
      kind: 'tool', tool: 'shell', command: 'git status', shellID: 'sh_1', shellRecord: true,
    });
  });

  it('maps a plugin report posted as a user message to a distinct notice', () => {
    const mapped = toMessageRecord({
      id: 'msg_quota',
      type: 'user',
      sessionID: 'ses_1',
      time: { created: 1 },
      text: '[OpenCode Quota report]\nQuota · 7 days',
      metadata: { opencodeQuota: { command: 'quota', at: 1 } },
    } as never, 'ses_1');

    expect(mapped?.info).toMatchObject({
      role: 'assistant', providerID: '', modelID: '', synthetic: true, noticeKind: 'plugin',
    });
    expect(toTranscriptEntry(mapped!)).toMatchObject({
      role: 'assistant', notice: true, noticeKind: 'plugin', text: '[OpenCode Quota report]\nQuota · 7 days',
    });
  });

  it('keeps composer user prompts as user messages', () => {
    const mapped = toMessageRecord({
      id: 'msg_user',
      type: 'user',
      sessionID: 'ses_1',
      time: { created: 1 },
      text: 'hello',
      metadata: { displayText: 'hello', agent: 'build', model: { providerID: 'openai', modelID: 'gpt-4.1-mini' } },
    } as never, 'ses_1');

    expect(mapped?.info).toMatchObject({ role: 'user' });
    expect(toTranscriptEntry(mapped!).notice).toBeUndefined();
  });

  it('hides internal synthetic prompt context from the transcript', () => {
    const reminder = toMessageRecord({
      id: 'msg_reminder',
      type: 'synthetic',
      sessionID: 'ses_1',
      time: { created: 1 },
      text: '<system-reminder>You are in Plan mode.</system-reminder>',
    } as never, 'ses_1');
    const instructions = toMessageRecord({
      id: 'msg_instructions',
      type: 'synthetic',
      sessionID: 'ses_1',
      time: { created: 2 },
      text: 'Instructions from: /repo/AGENTS.md\n# AGENTS.md',
      description: 'Loaded AGENTS.md',
      metadata: { instruction: { paths: ['/repo/AGENTS.md'] } },
    } as never, 'ses_1');
    const update = toMessageRecord({
      id: 'msg_update',
      type: 'synthetic',
      sessionID: 'ses_1',
      time: { created: 3 },
      text: '<system-update>You are in Plan mode.\n\nDo not modify files.</system-update>',
    } as never, 'ses_1');

    expect(reminder?.parts).toEqual([]);
    expect(toTranscriptEntry(reminder!).text).toBe('');
    expect(instructions?.parts).toEqual([]);
    expect(toTranscriptEntry(instructions!).text).toBe('');
    expect(update?.parts).toEqual([]);
    expect(toTranscriptEntry(update!).text).toBe('');
  });

  it('shares one inbox read between pending prompts and notices', async () => {
    const list = vi.fn(async () => [
      { id: 'prompt-1', type: 'user', sessionID: 'session-1', time: { created: 1 }, delivery: 'steer', payload: { text: 'hello', files: [{ uri: `media:${'a'.repeat(64)}`, mime: 'image/png', name: 'shot.png', bytes: 1234, width: 640, height: 480 }] } },
      { id: 'prompt-2', type: 'user', sessionID: 'session-1', time: { created: 2 }, delivery: 'steer', payload: { text: 'desktop prompt', metadata: { displayText: 'desktop prompt', agent: 'build' } } },
      { id: 'notice-1', type: 'synthetic', sessionID: 'session-1', time: { created: 3 }, delivery: 'steer', payload: { text: 'No workflows found.' } },
      { id: 'plugin-1', type: 'user', sessionID: 'session-1', time: { created: 4 }, delivery: 'steer', payload: { text: '[OpenCode Quota report]', metadata: { opencodeQuota: { command: 'quota', at: 1 } } } },
      { id: 'reminder-1', type: 'synthetic', sessionID: 'session-1', time: { created: 5 }, delivery: 'steer', payload: { text: '<system-reminder>Plan mode.</system-reminder>' } },
      { id: 'instructions-1', type: 'synthetic', sessionID: 'session-1', time: { created: 6 }, delivery: 'steer', payload: { text: 'Instructions from: /repo/AGENTS.md', metadata: { instruction: { paths: ['/repo/AGENTS.md'] } } } },
      { id: 'shell-notice-1', type: 'synthetic', sessionID: 'session-1', time: { created: 7 }, delivery: 'steer', payload: { text: '<shell id="sh_1" state="completed" command="ls">ok</shell>', metadata: { source: 'shell', shellID: 'sh_1', state: 'completed' } } },
      { id: 'update-1', type: 'synthetic', sessionID: 'session-1', time: { created: 8 }, delivery: 'steer', payload: { text: '<system-update>Plan mode.</system-update>' } },
    ]);
    h.api = { session: { inbox: { list } } };
    const client = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);

    const [prompts, notices] = await Promise.all([client.promptInbox!.list('session-1'), client.promptInbox!.listNotices('session-1')]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(prompts.map((prompt: any) => prompt.id)).toEqual(['prompt-1', 'prompt-2']);
    expect(prompts[0].attachments).toEqual([{ uri: `media:${'a'.repeat(64)}`, mime: 'image/png', filename: 'shot.png', bytes: 1234, width: 640, height: 480 }]);
    expect(notices).toEqual([
      { id: 'notice-1', sessionId: 'session-1', createdAt: 3, text: 'No workflows found.' },
      { id: 'plugin-1', sessionId: 'session-1', createdAt: 4, text: '[OpenCode Quota report]', kind: 'plugin' },
    ]);
  });

  it('maps a saved permission rule', () => {
    expect(mapSavedPermission({ id: 'rule-1', action: 'edit', resource: 'src/**', time: { created: 42 } })).toEqual({
      id: 'rule-1',
      action: 'edit',
      resource: 'src/**',
      createdAt: 42,
    });
    expect(mapSavedPermission({ id: 'rule-2', action: 'bash', resource: 'git *' })).toEqual({
      id: 'rule-2',
      action: 'bash',
      resource: 'git *',
    });
  });

  it('maps projects', () => {    expect(toProjectView({ id: 'project-1', canonical: '/workspace/demo', vcs: 'git', time: { created: 1, updated: 2 }, sandboxes: [] } as never)).toEqual({
      id: 'project-1',
      worktree: '/workspace/demo',
      sandboxes: [],
      vcs: 'git',
      time: { created: 1, initialized: 2 },
    });
    expect(toProjectView({ id: 'project-2', canonical: '/workspace/old', time: { created: 1, updated: 2, archived: 3 }, sandboxes: [] } as never).time).toEqual({
      created: 1,
      initialized: 2,
      archived: 3,
    });
  });

  it('maps model capabilities, limits, cost tiers, and reasoning signal', () => {
    function model(overrides: Record<string, unknown> = {}) {
      return {
        id: 'anthropic/sonnet',
        modelID: 'sonnet',
        providerID: 'anthropic',
        name: 'Sonnet',
        capabilities: { tools: true, input: ['text', 'image'], output: ['text'] },
        variants: [],
        time: { released: 0 },
        cost: [{ input: 3, output: 15, cache: { read: 0.3, write: 3.75 } }],
        status: 'active',
        enabled: true,
        limit: { context: 200000, output: 8192 },
        ...overrides,
      };
    }

    const mapped = toModelOptionRecord(model({
      cost: [
        { input: 3, output: 15, cache: { read: 0.3, write: 3.75 } },
        { tier: { type: 'context', size: 200000 }, input: 6, output: 22.5, cache: { read: 0.6, write: 7.5 } },
      ],
      variants: [{ id: 'high', settings: { reasoningEffort: 'high' } }],
    }) as never);
    expect(mapped.id).toBe('anthropic/sonnet');
    expect(mapped.variants).toEqual([{ id: 'high' }]);
    expect((mapped.capabilities as never as { reasoning: boolean }).reasoning).toBe(true);
    expect((mapped.capabilities as never as { attachment: boolean }).attachment).toBe(true);
    expect((mapped.capabilities as never as { toolcall: boolean }).toolcall).toBe(true);
    expect((mapped.capabilities as never as { input: unknown }).input).toEqual({ text: true, audio: false, image: true, video: false, pdf: false });
    expect(mapped.limit).toEqual({ context: 200000, output: 8192 });
    expect(mapped.cost).toEqual({
      input: 3 / 1_000_000, output: 15 / 1_000_000,
      cache: { read: 0.3 / 1_000_000, write: 3.75 / 1_000_000 },
      tiers: [{ input: 6 / 1_000_000, output: 22.5 / 1_000_000, cache: { read: 0.6 / 1_000_000, write: 7.5 / 1_000_000 }, tier: { type: 'context', size: 200000 } }],
    });
    expect(mapped.status).toBe('active');

    expect((toModelOptionRecord(model() as never).capabilities as never as { reasoning: boolean }).reasoning).toBe(false);
    expect((toModelOptionRecord(model({ variants: [{ id: 'fast', settings: { reasoning: false } }] }) as never).capabilities as never as { reasoning: boolean }).reasoning).toBe(false);
    expect((toModelOptionRecord(model({ cost: [], variants: [] }) as never).cost as never as { input: number }).input).toBe(0);
    expect((toModelOptionRecord(model({ cost: [{ tier: { type: 'context', size: 1000 }, input: 1, output: 2, cache: { read: 0, write: 0 } }] }) as never).cost as never as { input: number }).input).toBe(1 / 1_000_000);
    expect((toModelOptionRecord(model({ compatibility: { reasoningField: 'reasoning_content' } }) as never).capabilities as never as { reasoning: boolean }).reasoning).toBe(true);
  });

  it('switches V2 sessions to the selected model variant before submitting', async () => {
    const switchedModels: unknown[] = [];
    h.api = {
      session: {
        switchModel: async (input: unknown) => { switchedModels.push(input); },
        prompt: async () => ({ id: 'prompt-1', sessionID: 'session-1', type: 'user', payload: { text: 'hello' }, delivery: 'steer', time: { created: 1 } }),
        inbox: { list: async () => [], cancel: async () => undefined },
      },
    };
    const client = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
    const first = {
      sessionID: 'session-1',
      model: { providerID: 'opencode', modelID: 'deepseek-v4.1-flash-free' },
      variant: 'max',
      parts: [{ type: 'text' as const, text: 'hello' }],
    };
    await client.promptInbox!.prepare(first, { agent: false, model: false, instructions: false });
    await client.promptInbox!.submit(first, 'steer');
    const second = {
      sessionID: 'session-1',
      model: { providerID: 'opencode', modelID: 'deepseek-v4.1-flash-free' },
      variant: 'default',
      parts: [{ type: 'text' as const, text: 'hello' }],
    };
    await client.promptInbox!.prepare(second, { agent: false, model: false, instructions: false });
    await client.promptInbox!.submit(second, 'steer');
    expect(switchedModels).toEqual([
      { sessionID: 'session-1', model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'max' } },
      { sessionID: 'session-1', model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' } },
    ]);
  });
});

describe('v2 provider discovery and API-key auth', () => {
  it('keeps catalog providers addable and resolves auth methods through the filtered list', async () => {
    const providers = ['openai', 'opencode-go', 'env-provider', 'disabled'].map((id) => ({
      id, name: id, activation: id === 'disabled' ? 'disabled' : 'auto', integrationID: id,
    }));
    const integrations = providers.map(({ id }) => ({
      id, name: id, connections: id === 'env-provider' ? [{ type: 'env', name: 'API_KEY' }] : [],
      methods: [{ type: 'env', names: ['API_KEY'] }, { type: 'oauth', id: 'login', label: 'Sign in' }, { type: 'key', label: 'API key' }],
    }));
    let savedKey: unknown;
    let removedCredential: unknown;
    function model(overrides: Record<string, unknown> = {}) {
      return {
        id: 'anthropic/sonnet', modelID: 'sonnet', providerID: 'anthropic', name: 'Sonnet',
        capabilities: { tools: true, input: ['text'], output: ['text'] }, variants: [], time: { released: 0 },
        cost: [{ input: 1, output: 2, cache: { read: 0, write: 0 } }], status: 'active', enabled: true,
        limit: { context: 1, output: 1 }, ...overrides,
      };
    }
    const api: any = {
      credential: { remove: async ({ credentialID }: any) => { removedCredential = credentialID; } },
      provider: { list: async () => ({ data: providers }) },
      model: { list: async () => ({ data: providers.map(({ id }) => model({ providerID: id, enabled: id === 'openai' || id === 'disabled' })) }), default: async () => ({ data: null }) },
      integration: {
        list: async () => ({ data: integrations }),
        connect: { key: async ({ integrationID, key }: any) => {
          savedKey = { integrationID, key };
          (integrations.find((item) => item.id === integrationID)!.connections as any[]).push({ type: 'credential', id: 'credential-go', method: 'key' });
        } },
        oauth: { connect: async ({ methodID }: any) => {
          expect(methodID).toBe('login');
          return { data: { attemptID: 'attempt', url: 'https://example.com/login', mode: 'code' } };
        } },
      },
    };
    h.api = api;
    const client = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);

    expect(Array.from((await getProviders(client)).connected)).toEqual(['openai', 'env-provider']);

    // Real V2 servers omit unconnected providers and their models entirely.
    api.provider.list = async () => ({ data: providers.filter(({ id }) => id === 'openai') });
    integrations.push({ id: 'mcp-tools', name: 'Tools', metadata: { source: 'mcp' }, connections: [], methods: [{ type: 'oauth', id: 'mcp-login' }] } as any);
    const catalog = (await getProviders(client));
    expect(catalog.all.some((provider: any) => provider.id === 'opencode-go')).toBe(true);
    expect(catalog.all.some((provider: any) => provider.id === 'mcp-tools')).toBe(false);
    expect(Array.from((await getProviderAuthMethods(client.api!, { location: { directory: '/repo' } }))['opencode-go'], (method: any) => method.type)).toEqual(['oauth', 'api']);
    await client.providerOAuth!.start('opencode-go', 0);
    await setProviderCredentialsForClient(client, 'opencode-go', { key: 'test-go-key' });
    expect(savedKey).toEqual({ integrationID: 'opencode-go', key: 'test-go-key' });

    api.provider.list = async () => ({ data: providers });
    expect(Array.from((await getProviders(client)).connected)).toEqual(['openai', 'opencode-go', 'env-provider']);
    providers.find(({ id }) => id === 'opencode-go')!.integrationID = 'openai';
    integrations.find(({ id }) => id === 'openai')!.methods = [{ type: 'oauth', id: 'console-login', label: 'Console account' }];
    expect(Array.from((await getProviderAuthMethods(client.api!, { location: { directory: '/repo' } }))['opencode-go'], (method: any) => method.type)).toEqual(['oauth', 'api']);
    await setProviderCredentialsForClient(client, 'opencode-go', { key: 'second-go-key' });
    expect(savedKey).toEqual({ integrationID: 'opencode-go', key: 'second-go-key' });
    await removeProviderCredentials(client, 'opencode-go');
    expect(removedCredential).toBe('credential-go');
  });

  it('maps V2 integration form fields into normalized auth prompts', async () => {
    h.api = {
      provider: { list: async () => ({ data: [{ id: 'openai', name: 'OpenAI', integrationID: 'openai' }] }) },
      integration: {
        list: async () => ({ data: [{
          id: 'openai', name: 'OpenAI', connections: [],
          methods: [{ id: 'browser', type: 'oauth', label: 'Sign in', form: [
            { key: 'account', type: 'string', title: 'Account', options: [{ value: 'a', label: 'A' }] },
            { key: 'device', type: 'boolean', title: 'Device', default: true },
            { key: 'limit', type: 'integer', title: 'Limit', minimum: 1, maximum: 9 },
          ] }],
        }] }),
      },
    };
    const client = buildV2Client({ serverUrl: 'http://test', directory: '/repo', username: '', password: '' } as never);
    const methods = (await getProviderAuthMethods(client.api!, { location: { directory: '/repo' } })) as Record<string, { prompts?: Record<string, unknown>[] }[]>;
    expect(methods.openai[0].prompts?.map((prompt) => prompt.type)).toEqual(['select', 'boolean', 'integer']);
    expect(methods.openai[0].prompts?.[0].options).toEqual([{ label: 'A', value: 'a' }]);
    expect(methods.openai[0].prompts?.[1].defaultValue).toBe(true);
    expect(methods.openai[0].prompts?.[2]).toMatchObject({ min: 1, max: 9 });
  });
});

vi.mock('@/shared/contracts/server-url', () => ({ getServerBase: () => ({ origin: 'http://test', pathPrefix: '' }) }));

describe('agent catalog metadata', () => {
  it('preserves V2 primary/subagent visibility without guessing by name', () => {
    expect(toAgentView({ id: 'summary', mode: 'all', hidden: false, description: 'Custom summary' } as never)).toEqual({ name: 'summary', mode: 'all', hidden: false, description: 'Custom summary' });
    expect(toAgentView({ id: 'custom', mode: 'primary', hidden: true } as never)).toMatchObject({ mode: 'primary', hidden: true });
  });

  it('uses the last explicitly configured default, even when later documents omit it', () => {
    expect(toConfigView([{ type: 'document', info: { default_agent: 'build' } }, { type: 'document', info: { default_agent: 'review' } }, { type: 'document', info: {} }]).default_agent).toBe('review');
    expect(toConfigView([{ type: 'document', info: {} }]).default_agent).toBeUndefined();
  });
});
