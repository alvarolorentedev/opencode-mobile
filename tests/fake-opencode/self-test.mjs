#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { createState } from './state.mjs';
import { extensionAgents, pluginGuiPackage } from './extensions.mjs';
import { runProjectFileShell } from './project-files.mjs';
import { OpenCode } from '@opencode/client';

const agentState = createState('happy-path');
agentState.extensions.files.set(`${agentState.extensions.root}/opencode.jsonc`, JSON.stringify({ agents: { plan: { disabled: true } } }));
agentState.extensions.files.set(`${agentState.project.canonical}/.opencode/agents/hidden-helper.md`, '---\nmode: subagent\nhidden: true\n---\nInternal helper.\n');
agentState.extensions.files.set(`${agentState.project.canonical}/.opencode/agents/disabled-helper.md`, '---\ndisabled: true\n---\nDisabled helper.\n');
const effectiveAgents = extensionAgents(agentState, agentState.project.canonical);
assert(!effectiveAgents.some((agent) => agent.id === 'plan' || agent.id === 'disabled-helper'), 'Disabled agents must be absent from the effective registry');
assert(effectiveAgents.some((agent) => agent.id === 'hidden-helper' && agent.mode === 'subagent' && agent.hidden), 'Hidden helpers must retain metadata for server-owned delegation');

const guiState = createState('happy-path');
guiState.extensions.files.set(`${guiState.extensions.root}/opencode.jsonc`, JSON.stringify({ plugins: ['@acme/gui-demo'] }));
const guiPackage = pluginGuiPackage(guiState, '@acme/gui-demo');
assert(guiPackage?.files?.some((file) => file.path === 'plugin.toml'), 'Psychoscript GUI fixture must include plugin.toml');
assert(guiPackage.files.some((file) => file.path === 'init.js') && guiPackage.revision, 'Psychoscript GUI fixture must include its module and revision');
assert(!('code' in guiPackage), 'Psychoscript GUI fixture must not use the legacy code field');

const filesState = createState('happy-path');
const fileCommand = (target, expected = '') => `sh -c '' opencode-files '/workspace/demo-project' 'src/demo.ts' 'file' '/workspace/secondary-project' '${target}' 'copy' ${expected ? `'${expected}'` : ''}`;
assert(runProjectFileShell(filesState, fileCommand('copied.ts')).output === 'missing', 'File preflight must inspect the destination');
assert(runProjectFileShell(filesState, fileCommand('copied.ts', 'missing')).output === 'ok', 'File copy must succeed');
assert(filesState.filesByDirectory['/workspace/secondary-project']['copied.ts'] === filesState.files['src/demo.ts'], 'File copy must retain bytes across workspaces');
assert(runProjectFileShell(filesState, fileCommand('copied.ts', 'missing')).output === 'OCF:changed', 'Stale destination token must be rejected');
assert(runProjectFileShell(filesState, fileCommand('../outside')).output === 'OCF:unsafe', 'File mutations must reject traversal');

const port = 4196;
const prefix = '/api';
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['tests/fake-opencode/server-v1.mjs'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    FAKE_OPENCODE_BASE_PATH: prefix,
    FAKE_OPENCODE_PORT: String(port),
    FAKE_OPENCODE_SCENARIO: 'happy-path',
  },
  stdio: 'inherit',
});

const v2Port = 4197;
const v2Origin = `http://127.0.0.1:${v2Port}`;
let v2Server;

async function response(pathname, init) {
  return fetch(`${origin}${prefix}${pathname}`, init);
}

async function request(pathname, init) {
  const result = await response(pathname, init);
  if (!result.ok) throw new Error(`${pathname} failed with ${result.status}`);
  if (result.status === 204) return undefined;
  return result.json();
}

function json(method, body) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function checkPtySocket(ptyId, ticket) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${prefix}/pty/${ptyId}/connect?ticket=${ticket}`);
    let output = '', submitted = false;
    const timeout = setTimeout(() => reject(new Error('PTY WebSocket timed out')), 2000);
    socket.on('message', (chunk) => {
      output += chunk.toString();
      if (!output.includes('$ ')) return;
      if (!output.includes('ran: echo sdk')) {
        if (!submitted) { submitted = true; socket.send('echo '); socket.send('sdk\r'); }
        return;
      }
      clearTimeout(timeout);
      socket.close();
      resolve();
    });
    socket.on('error', reject);
  });
}

async function assertStatus(pathname, status, init) {
  const result = await response(pathname, init);
  assert(result.status === status, `${pathname} returned ${result.status}, expected ${status}`);
}

async function waitUntilReady() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      if ((await response('/path')).ok) return;
    } catch {
      // Server startup is intentionally polled.
    }
    await sleep(100);
  }
  throw new Error('Fake server did not start');
}

async function waitForV2Ready() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      if ((await fetch(`${v2Origin}/api/info`)).ok) return;
    } catch {
      // Server startup is intentionally polled.
    }
    await sleep(100);
  }
  throw new Error('Fake V2 server did not start');
}

async function nextEvent(reader, predicate) {
  const decoder = new TextDecoder();
  let buffer = '';
  const expiresAt = Date.now() + 3_000;
  while (Date.now() < expiresAt) {
    const { done, value } = await Promise.race([
      reader.read(),
      sleep(3_000).then(() => ({ done: true, value: undefined })),
    ]);
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() || '';
    for (const frame of frames) {
      const line = frame.split('\n').find((entry) => entry.startsWith('data: '));
      if (line) {
        const event = JSON.parse(line.slice(6));
        if (predicate(event)) return event;
      }
    }
  }
  throw new Error('Timed out waiting for SSE event');
}

try {
  await waitUntilReady();

  const pathPayload = await request('/path');
  assert(pathPayload.directory === '/workspace', 'Missing fake path payload');
  assert((await request('/global/health')).version === '1.18.3', 'Unexpected health version');
  assert((await request('/project')).some((project) => project.id === 'project-secondary'), 'Missing secondary project fixture');
  assert(Object.keys(await request('/mcp')).length === 1, 'Expected MCP diagnostic');
  assert((await request('/agent')).some((agent) => agent.name === 'build' && agent.mode === 'primary'), 'V1 agent catalog must preserve selection metadata');
  assert((await request('/lsp')).length === 1, 'Expected LSP diagnostic');
  assert((await request('/formatter')).length === 1, 'Expected formatter diagnostic');

  const auth = { type: 'api', key: 'sk-self-test' };
  await request('/auth/openrouter', json('PUT', auth));
  const authorization = await request('/provider/openai/oauth/authorize', json('POST', { method: 0 }));
  assert(authorization.method === 'code', 'OAuth authorize body was not handled');
  await request('/provider/openai/oauth/callback', json('POST', { method: 0, code: 'fake-code' }));

  assert((await request('/command')).some((command) => command.name === 'review' && command.description), 'Expected described command fixture');
  await assertStatus('/file', 400);
  assert((await request('/find/file?query=demo&directory=/workspace/demo-project')).includes('src/demo.ts'), 'Expected file search result');
  assert((await request('/find?pattern=OpenCode')).some((match) => match.path.text === 'README.md'), 'Expected text search result');
  assert((await request('/find/symbol?query=feature'))[0].name === 'feature', 'Expected symbol search result');
  assert((await request('/file?path=src&directory=/workspace/demo-project')).some((node) => node.name === 'demo.ts' && node.type === 'file'), 'Expected file list result');
  await assertStatus('/find', 400);
  assert((await request('/file/content?path=src%2Fdemo.ts&directory=/workspace/demo-project')).content.includes('1.18.3'), 'Expected file content');
  const v1Binary = await request('/file/content?path=assets%2Fpixel.png&directory=/workspace/demo-project');
  assert(v1Binary.type === 'binary' && v1Binary.content === '', 'V1 must not expose binary file bytes');
  assert((await request('/file/status')).length === 1, 'Expected initial file status');
  assert((await request('/vcs')).branch === 'main', 'Expected VCS info');
  assert((await request('/vcs/status')).length === 0, 'Expected clean VCS status');
  const patch = 'diff --git a/src/demo.ts b/src/demo.ts\n--- a/src/demo.ts\n+++ b/src/demo.ts\n@@ -1 +1 @@\n-export const demo = "OpenCode 1.18.3";\n+export const demo = "OpenCode SDK 1.18.3";\n';
  assert((await request('/vcs/apply', json('POST', { patch }))).applied, 'VCS apply failed');
  assert((await request('/vcs/diff?mode=git'))[0].file === 'src/demo.ts', 'Expected structured VCS diff');
  assert((await request('/vcs/diff?mode=branch'))[0].file === 'README.md', 'Expected branch-scoped VCS diff');
  await assertStatus('/vcs/diff', 400);
  assert((await request('/vcs/diff/raw')) === patch, 'Expected raw VCS diff');
  await assertStatus('/vcs/apply', 400, json('POST', { patch }));

  assert((await request('/pty/shells')).some((shell) => shell.name === 'bash'), 'Expected PTY shells');
  const pty = await request('/pty', json('POST', { command: '/bin/sh', args: ['-l'], title: 'Smoke terminal' }));
  assert((await request(`/pty/${pty.id}`)).command === '/bin/sh', 'PTY get failed');
  assert((await request(`/pty/${pty.id}`, json('PUT', { title: 'Renamed terminal', size: { rows: 30, cols: 100 } }))).title === 'Renamed terminal', 'PTY update failed');
  await assertStatus(`/pty/${pty.id}/connect-token`, 403, { method: 'POST' });
  const ptyTicket = (await request(`/pty/${pty.id}/connect-token`, { method: 'POST', headers: { 'x-opencode-ticket': '1' } })).ticket;
  assert(ptyTicket === `ticket-${pty.id}`, 'PTY token failed');
  await checkPtySocket(pty.id, ptyTicket);
  // Optional gateway-header gate applies to REST and the PTY upgrade.
  await request('/__control/headers', json('POST', { required: { 'CF-Access-Client-Id': 'v1-client', 'CF-Access-Client-Secret': 'v1-secret' } }));
  assert((await response('/config')).status === 401, 'V1 without gateway headers must be rejected');
  const gatewayHeaders = { 'CF-Access-Client-Id': 'v1-client', 'CF-Access-Client-Secret': 'v1-secret' };
  assert((await response('/config', { headers: gatewayHeaders })).ok, 'V1 with gateway headers must authenticate');
  const gate = await request('/__control/headers');
  assert(gate.data.received['CF-Access-Client-Id'] === 'v1-client' && gate.data.paths.includes('/config'), 'V1 header evidence missing');
  const rejectedUpgrade = new WebSocket(`ws://127.0.0.1:${port}${prefix}/pty/${pty.id}/connect?ticket=${ptyTicket}`);
  assert(await new Promise((resolve) => {
    rejectedUpgrade.once('open', () => resolve(false));
    rejectedUpgrade.once('error', () => resolve(true));
  }), 'PTY upgrade must reject missing gateway headers');
  await new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${prefix}/pty/${pty.id}/connect?ticket=${ptyTicket}`, { headers: gatewayHeaders });
    socket.once('open', () => { socket.close(); resolve(); });
    socket.once('error', reject);
  });
  assert((await request('/__control/headers')).data.paths.some((path) => path.startsWith(`/pty/${pty.id}/connect`)), 'PTY upgrade must carry gateway headers');
  await request('/__control/headers', json('POST', { required: {} }));
  assert((await request('/pty')).length === 1, 'PTY list failed');
  await request(`/pty/${pty.id}`, { method: 'DELETE' });
  await assertStatus(`/pty/${pty.id}`, 404);

  const worktree = await request('/experimental/worktree', json('POST', { name: 'sdk-smoke' }));
  assert((await request('/experimental/worktree')).includes(worktree.directory), 'Worktree list failed');
  assert(await request('/experimental/worktree/reset', json('POST', { directory: worktree.directory })), 'Worktree reset failed');
  await assertStatus('/experimental/worktree', 400, json('POST', { name: 'sdk-smoke' }));
  assert(await request('/experimental/worktree', json('DELETE', { directory: worktree.directory })), 'Worktree remove failed');
  await assertStatus('/experimental/worktree/reset', 400, json('POST', { directory: worktree.directory }));

  const mcpConfig = { type: 'remote', url: 'https://mcp.example.test', enabled: true };
  assert((await request('/mcp', json('POST', { name: 'remote-tools', config: mcpConfig })))['remote-tools'].status === 'connected', 'MCP add failed');
  await request('/mcp/remote-tools/disconnect', { method: 'POST' });
  assert((await request('/mcp'))['remote-tools'].status === 'disabled', 'MCP disconnect failed');
  await request('/mcp/remote-tools/connect', { method: 'POST' });
  const mcpOauth = await request('/mcp/remote-tools/auth', { method: 'POST' });
  assert(mcpOauth.oauthState === 'oauth-remote-tools', 'MCP OAuth start failed');
  assert((await request('/mcp/remote-tools/auth/callback', json('POST', { code: 'mcp-code' }))).status === 'connected', 'MCP OAuth callback failed');
  assert((await request('/mcp/remote-tools/auth', { method: 'DELETE' })).success, 'MCP OAuth remove failed');
  await assertStatus('/mcp/missing/connect', 404, { method: 'POST' });
  await request('/config', json('PATCH', { mcp: { 'remote-tools': { ...mcpConfig, enabled: false } } }));
  assert((await request('/mcp'))['remote-tools'].status === 'disabled', 'Config-backed MCP disable failed');
  await assertStatus('/config', 400, json('PATCH', { mcp: { 'remote-tools': null } }));
  assert((await request('/config')).mcp['remote-tools'], 'Rejected MCP deletion changed config');

  const session = await request('/session', json('POST', { title: 'Smoke session' }));
  const sessionId = session.id;
  assert(sessionId, 'Session creation failed');
  const secondarySession = await request('/session?directory=%2Fworkspace%2Fsecondary-project', json('POST', { title: 'Secondary session' }));
  assert((await request('/session?directory=%2Fworkspace%2Fsecondary-project')).some((entry) => entry.id === secondarySession.id), 'Secondary session was not scoped to its project');
  assert(!(await request('/session?directory=%2Fworkspace%2Fdemo-project')).some((entry) => entry.id === secondarySession.id), 'Secondary session leaked into the default project');
  assert((await request('/session')).some((entry) => entry.id === secondarySession.id), 'Unscoped session list did not include the secondary project session');
  const scopedStatuses = await request('/session/status?directory=%2Fworkspace%2Fdemo-project');
  assert(!(secondarySession.id in scopedStatuses), 'Scoped status leaked another project session');
  const unscopedStatuses = await request('/session/status');
  assert(secondarySession.id in unscopedStatuses, 'Unscoped status missing another project session');
  const renamed = await request(`/session/${sessionId}`, json('PATCH', { title: 'Renamed smoke session' }));
  assert(renamed.title === 'Renamed smoke session', 'Session rename failed');

  await request(`/session/${sessionId}/prompt_async`, json('POST', {
    parts: [{ type: 'text', text: 'Validate fake server flow' }],
  }));
  await sleep(900);
  const messages = await request(`/session/${sessionId}/message`);
  const userMessage = messages.find((message) => message.info.role === 'user');
  assert(messages.length >= 2, 'Expected user and assistant messages');
  const newestPage = await response(`/session/${sessionId}/message?limit=1`);
  const newest = await newestPage.json();
  assert(newest[0].info.id === messages.at(-1).info.id, 'V1 must start with the newest page');
  const older = await request(`/session/${sessionId}/message?limit=1&before=${encodeURIComponent(newestPage.headers.get('x-next-cursor'))}`);
  assert(older[0].info.id === messages.at(-2).info.id, 'V1 cursor must retrieve the previous page');
  assert((await request(`/session/${sessionId}/diff`)).length === 0, 'Expected message-scoped diff contract');
  assert((await request(`/session/${sessionId}/diff?messageID=${userMessage.info.id}`)).length > 0, 'Expected user message diff payload');
  assert((await request('/file/status')).length === 2, 'Expected completed task file status');
  assert(await request(`/session/${sessionId}/init`, json('POST', { modelID: 'gpt-4.1-mini', providerID: 'openai', messageID: userMessage.info.id })), 'Session init failed');
  await assertStatus(`/session/${sessionId}/init`, 400, json('POST', {}));
  const shellMessage = await request(`/session/${sessionId}/shell`, json('POST', { agent: 'build', command: 'npm test' }));
  assert(shellMessage.parts[0].text.includes('/shell npm test'), 'Session shell failed');

  const commandMessage = await request(`/session/${sessionId}/command`, json('POST', { command: 'review', arguments: 'src' }));
  assert(commandMessage.parts[0].text.includes('/review src'), 'Command execution failed');
  const forked = await request(`/session/${sessionId}/fork`, json('POST', {}));
  assert(forked.parentID === sessionId, 'Session fork failed');
  assert((await request(`/session/${sessionId}/children`)).some((child) => child.id === forked.id), 'Session children failed');
  await assertStatus('/session/missing/children', 404);
  await request(`/session/${sessionId}/summarize`, json('POST', { providerID: 'openai', modelID: 'gpt-4.1-mini' }));
  assert((await request(`/session/${sessionId}`)).title.trim(), 'Compatibility title summarization missing');
  assert((await request(`/session/${sessionId}/share`, { method: 'POST' })).share.url, 'Session share failed');
  assert(!(await request(`/session/${sessionId}/share`, { method: 'DELETE' })).share, 'Session unshare failed');
  const messageId = (await request(`/session/${sessionId}/message`))[0].info.id;
  assert((await request(`/session/${sessionId}/revert`, json('POST', { messageID: messageId }))).revert.messageID === messageId, 'Session revert failed');
  assert(!(await request(`/session/${sessionId}/unrevert`, { method: 'POST' })).revert, 'Session unrevert failed');
  const archived = await request(`/session/${sessionId}`, json('PATCH', { time: { archived: 1234567890 } }));
  assert(archived.time.archived === 1234567890, 'Session archive failed');
  assert(!(await request('/session')).some((entry) => entry.id === sessionId), 'Archived session leaked into active list');
  assert((await request('/experimental/session?archived=true')).some((entry) => entry.id === sessionId && entry.project.id === 'project-demo'), 'Experimental archived list failed');
  assert((await request('/experimental/session?archived=true')).some((entry) => entry.id === forked.id && !entry.time.archived), 'archived=true must include active sessions');
  assert(!(await request('/experimental/session?archived=false')).some((entry) => entry.id === sessionId), 'archived=false must exclude archived sessions');
  await request('/__control/reset', json('POST', { scenario: 'permission' }));
  const permissionSession = await request('/session', json('POST', { title: 'Permission session' }));
  const abortController = new AbortController();
  const streamResponse = await response('/global/event', { signal: abortController.signal });
  assert(streamResponse.ok && streamResponse.body, 'Global event stream failed');
  const reader = streamResponse.body.getReader();
  await request(`/session/${permissionSession.id}/prompt_async`, json('POST', {
    parts: [{ type: 'text', text: 'Trigger permission' }],
  }));
  const envelope = await nextEvent(reader, (event) => event.payload?.type === 'permission.asked');
  assert(envelope.directory === '/workspace/demo-project', 'Global event directory missing');
  assert(envelope.payload.properties.id, 'Permission event did not include the full request');
  assert((await request('/permission')).length === 1, 'Pending permission list failed');
  await request(
    `/permission/${envelope.payload.properties.id}/reply`,
    json('POST', { reply: 'once' }),
  );
  abortController.abort();

  await request(`/session/${permissionSession.id}`, { method: 'DELETE' });
  assert(!(await response(`/session/${permissionSession.id}`)).ok, 'Session delete failed');
  await request('/__control/reset', json('POST', { scenario: 'question' }));
  const questionSession = await request('/session', json('POST', { title: 'Question session' }));
  await request(`/session/${questionSession.id}/prompt_async`, json('POST', {
    parts: [{ type: 'text', text: 'Trigger question' }],
  }));
  await sleep(800);
  assert((await request(`/session/${questionSession.id}/message`)).length === 1, 'Reset leaked a scheduled completion into the question scenario');
  assert((await request('/session/status'))[questionSession.id].type === 'busy', 'Reset completion changed the question session status');
  const questions = await request('/question');
  assert(questions.length === 1, 'Pending question list failed');
  await request(`/question/${questions[0].id}/reply`, json('POST', { answers: [['Minimal']] }));

  // --- OpenCode 2 contract -------------------------------------------------
  v2Server = spawn(process.execPath, ['tests/fake-opencode/server.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      FAKE_OPENCODE_PORT: String(v2Port),
      FAKE_OPENCODE_SCENARIO: 'happy-path',
    },
    stdio: 'inherit',
  });
  await waitForV2Ready();

  async function v2request(pathname, init) {
    const result = await fetch(`${v2Origin}${pathname}`, init);
    if (!result.ok) throw new Error(`${pathname} failed with ${result.status}`);
    if (result.status === 204) return undefined;
    return result.json();
  }

  const v2Info = await v2request('/api/info');
  assert(v2Info.version === '2.4.2', 'V2 server info missing');
  const classified = await v2request('/api/experimental/generate/text', json('POST', {
    prompt: 'What is 2 + 2?',
    model: { id: 'openai/gpt-4.1-nano', providerID: 'openai' },
  }));
  assert(classified.data.text === 'simple', 'Classifier text endpoint must return a tier');
  const code = await v2request('/__control/pairing', json('POST', { password: 'local-password' }));
  assert((await fetch(`${v2Origin}/api/info`)).status === 401, 'Protected V2 info must require credentials');
  const token = await v2request(`/auth/connect/${code.code}`, { headers: { Accept: 'application/json' } });
  assert(typeof token.token === 'string', 'Local pairing must return a session token');
  assert((await fetch(`${v2Origin}/auth/connect/${code.code}`)).status === 401, 'Local pairing codes must work only once');
  assert((await v2request('/api/info', { headers: { Authorization: `Basic ${Buffer.from(`opencode:${token.token}`).toString('base64')}` } })).version === '2.4.2', 'Pairing tokens must authenticate API requests');
  const expired = await v2request('/__control/pairing', json('POST', { expired: true }));
  assert((await fetch(`${v2Origin}/auth/connect/${expired.code}`)).status === 401, 'Expired local codes must fail');
  await v2request('/__control/reset', json('POST', { scenario: 'happy-path' }));
  const networkBefore = await v2request('/__control/network');
  assert(networkBefore.data.latencyMs === 0 && networkBefore.data.failRate === 0, 'Network profile must start clean');
  await v2request('/__control/network', json('POST', { latencyMs: 60, jitterMs: 0, failRate: 0, sseKeepaliveMs: 250 }));
  const delayedStart = Date.now();
  await fetch(`${v2Origin}/api/info`);
  assert(Date.now() - delayedStart >= 50, 'Injected network latency was not applied');
  assert((await v2request('/__control/network')).data.sseKeepaliveMs === 250, 'Network profile must be reported');
  await v2request('/__control/network', json('POST', {}));
  assert((await v2request('/__control/network')).data.latencyMs === 0, 'Network profile must reset');
  const initialProviders = (await v2request('/api/provider')).data;
  assert(initialProviders.length === 1 && initialProviders[0].id === 'openai', 'V2 lists active providers, not its unconnected catalog');
  const integrations = (await v2request('/api/integration')).data;
  assert(integrations.some((item) => item.id === 'opencode-go' && item.connections.length === 0 && item.methods.some((method) => method.type === 'key')), 'V2 unconnected Go key integration missing');
  const keyPath = '/api/integration/opencode-go/connect/key?location[directory]=/workspace/demo-project';
  const emptyKey = await fetch(`${v2Origin}${keyPath}`, json('POST', { key: '' }));
  assert(emptyKey.status === 400, 'V2 key login must reject an empty key');
  const missingKeyLocation = await fetch(`${v2Origin}/api/integration/opencode-go/connect/key`, json('POST', { key: 'test-key' }));
  assert(missingKeyLocation.status === 400, 'V2 key login must include location');
  await v2request(keyPath, json('POST', { key: 'test-go-key' }));
  assert((await v2request('/api/provider')).data.some((item) => item.id === 'opencode-go'), 'V2 key login must activate Go');
  assert((await v2request('/api/model')).data.some((item) => item.providerID === 'opencode-go' && item.enabled), 'V2 key login must expose Go models');
  assert((await v2request('/api/integration')).data.find((item) => item.id === 'opencode-go').connections.some((connection) => connection.method === 'key'), 'V2 key login must retain the credential connection');
  const v2Directory = '/workspace/secondary-project';
  const v2Session = (await v2request('/api/session', json('POST', { title: 'V2 smoke session', location: { directory: v2Directory } }))).data;
  assert(v2Session.model?.id === 'openai/gpt-4.1-mini' && v2Session.model.providerID === 'openai', 'V2 session did not expose a model');
  assert(v2Session.tokens?.input === 0 && v2Session.cost === 0, 'V2 session did not expose usage fields');
  await v2request('/__control/background', json('POST', {
    jobs: [{ kind: 'shell', id: 'job_1', sessionID: v2Session.id, status: 'running', time: { started: Date.now() }, shellID: 'sh_1', command: 'bun run build' }],
    automations: [{ id: 'aut_1', name: 'Nightly audit', projectID: 'project-demo', directory: v2Directory, trigger: { type: 'every', every: '1 day' }, tz: 'UTC', action: { type: 'prompt' }, status: 'active', runCount: 2, nextDueAt: Date.now() + 86_400_000, lastRunAt: Date.now() - 86_400_000, lastOutcome: 'fired', time: { created: 1, updated: 2 } }],
  }));
  const jobs = await v2request(`/api/experimental/job?sessionID=${v2Session.id}&descendants=true`);
  assert(jobs.data.length === 1 && jobs.data[0].kind === 'shell', 'V2 job list must return the seeded background job');
  await v2request('/api/experimental/job/job_1/cancel', { method: 'POST' });
  assert((await v2request(`/api/experimental/job?sessionID=${v2Session.id}`)).data[0].status === 'cancelled', 'V2 job cancel must settle the job');
  const limits = await v2request('/api/experimental/usage/limits');
  assert(limits.data.workspace.id === 'ws-fake' && limits.data.go && limits.data.budgets.length === 1, 'V2 usage limits must expose Go and Console budgets');
  const automations = await v2request('/api/experimental/automation');
  assert(automations.data.length === 1 && automations.data[0].id === 'aut_1', 'V2 automation list must return the seeded automation');
  assert((await v2request('/api/experimental/automation/aut_1/pause', { method: 'POST' })).data.status === 'paused', 'V2 automation pause must return the paused automation');
  const missingPrompt = await fetch(`${v2Origin}/api/session/ses_missing/prompt`, json('POST', { text: 'Missing session' }));
  assert(missingPrompt.status === 404, 'V2 prompts must reject a missing session');

  const v2Api = OpenCode.make({ baseUrl: v2Origin });
  for (const directory of ['/workspace/demo-project', '/workspace/secondary-project']) {
    const listed = await v2Api.file.list({ location: { directory }, path: 'src' });
    assert(listed.data.some((entry) => entry.path === 'src/demo.ts'), 'V2 directory entries must be relative to the workspace');
    const found = await v2Api.file.find({ location: { directory }, query: 'demo' });
    assert(found.data.some((entry) => entry.path === 'src/demo.ts'), 'V2 scoped file search missing');
    const content = new TextDecoder().decode(await v2Api.file.read({ location: { directory }, path: 'src/demo.ts' }));
    assert(content.includes(directory.endsWith('secondary-project') ? directory : 'OpenCode 1.18.3'), 'V2 file reads must respect the directory');
    const binary = await v2Api.file.read({ location: { directory }, path: 'assets/pixel.png' });
    assert(binary.length > 8 && binary[0] === 0x89 && binary[1] === 0x50, 'V2 file reads must preserve binary bytes');
  }
  assert((await fetch(`${v2Origin}/api/fs/list`)).status === 400, 'V2 file listing requires location');
  const fileScope = { location: { directory: v2Directory } };
  const filesystemRootListing = await v2Api.file.list({ ...fileScope, path: '/' });
  assert(filesystemRootListing.data.some((entry) => entry.name === 'workspace' && entry.type === 'directory'), 'V2 absolute listings must support the filesystem root');
  const browsedDirectory = '/workspace/browse-only';
  const rootListing = await v2Api.file.list({ ...fileScope, path: '/workspace' });
  assert(rootListing.data.some((entry) => entry.name === 'browse-only' && entry.type === 'directory'), 'V2 absolute listings must expose folders outside the location');
  const browseListing = await v2Api.file.list({ ...fileScope, path: browsedDirectory });
  assert(browseListing.data.some((entry) => entry.name === 'src' && entry.type === 'directory'), 'V2 absolute listings must return the requested folder');
  assert(!(await v2Api.project.list({ archived: true })).some((project) => project.canonical === browsedDirectory), 'Browsing an absolute folder must not create a project');
  const savedText = 'export const demo = "V2 😀";\n';
  await v2Api.file.write({ ...fileScope, path: 'src/demo.ts', payload: new TextEncoder().encode(savedText) });
  assert(new TextDecoder().decode(await v2Api.file.read({ ...fileScope, path: 'src/demo.ts' })) === savedText, 'Native file writes must preserve UTF-8 bytes');
  assert((await v2Api.vcs.status(fileScope)).data.some((entry) => entry.file === 'src/demo.ts'), 'Native file status missing');
  for (const mode of ['auto', 'code']) {
    const name = `tools-${mode}`;
    await v2Api.mcp.add({ ...fileScope, server: name, config: { type: 'remote', url: 'https://tools.test/mcp' } });
    const entry = (await v2Api.mcp.list(fileScope)).data.find((item) => item.name === name);
    assert(entry.integrationID, 'MCP OAuth must expose its integration ID');
    const integration = (await v2Api.integration.get({ ...fileScope, integrationID: entry.integrationID })).data;
    const input = { ...fileScope, integrationID: entry.integrationID, methodID: integration.methods[0].id };
    const attempt = (await v2Api.integration.oauth.connect(input)).data;
    assert(attempt.mode === mode, 'Authorization mode must remain native');
    const target = { ...fileScope, integrationID: entry.integrationID, attemptID: attempt.attemptID };
    assert((await v2Api.integration.oauth.status(target)).data.status === 'pending', 'OAuth must wait for server completion');
    if (mode === 'auto') await fetch(attempt.url); else await v2Api.integration.oauth.complete({ ...target, code: '123' });
    assert((await v2Api.integration.oauth.status(target)).data.status === 'complete', 'OAuth completion missing');
    await v2Api.integration.oauth.cancel(target);
    let cancelled = false;
    try { await v2Api.integration.oauth.status(target); } catch { cancelled = true; }
    assert(cancelled, 'Cancelled OAuth attempts must be removed');
  }
  const addedDirectory = '/workspace/v2-added-project';
  const addedLocation = await v2Api.location.get({ location: { directory: addedDirectory } });
  assert(addedLocation.project.canonical === addedDirectory, 'V2 location resolution must report the added directory');
  assert((await v2Api.project.list()).some((project) => project.canonical === addedDirectory), 'V2 location boots must persist the added project');
  const archivedDirectory = '/workspace/archived-project';
  assert(!(await v2Api.project.list()).some((project) => project.canonical === archivedDirectory), 'Archived projects must stay out of the default catalog');
  assert((await v2Api.project.list({ archived: true })).some((project) => project.canonical === archivedDirectory && project.time.archived), 'Archived catalogs must include archived projects');
  const restoredLocation = await v2Api.location.get({ location: { directory: archivedDirectory } });
  assert(restoredLocation.project.canonical === archivedDirectory, 'Restoring must resolve the archived directory');
  assert((await v2Api.project.list()).some((project) => project.canonical === archivedDirectory), 'Resolving an archived directory must restore it');
  const nestedLocation = await v2Api.location.get({ location: { directory: '/workspace/demo-project/src' } });
  assert(nestedLocation.project.canonical === '/workspace/demo-project' && nestedLocation.project.directory === '/workspace/demo-project', 'V2 nested locations must resolve to their owning project');
  const createdWorktree = await v2Api.worktree.create({ projectID: 'project-demo', name: 'v2-smoke' });
  assert((await v2Api.worktree.list({ projectID: 'project-demo' })).some((entry) => entry.directory === createdWorktree.directory), 'V2 worktree inventory missing');
  const worktreeLocation = await v2Api.location.get({ location: { directory: createdWorktree.directory } });
  assert(worktreeLocation.project.id === 'project-demo', 'Worktrees retain their parent project');
  assert(worktreeLocation.project.directory === createdWorktree.directory && worktreeLocation.project.canonical === '/workspace/demo-project', 'V2 worktrees must keep their own directory under the owning project');
  await v2Api.worktree.remove({ projectID: 'project-demo', directory: createdWorktree.directory, force: true });
  await v2request('/api/session', json('POST', { title: 'Other workspace session' }));
  const scopedSessions = await v2Api.session.list({ directory: v2Directory });
  assert(scopedSessions.data.length === 1 && scopedSessions.data[0].id === v2Session.id, 'V2 scoped lists must exclude other workspace sessions');
  assert((await v2Api.session.list()).data.length === 2, 'V2 unscoped lists must include all workspace sessions');
  const v2EventsController = new AbortController();
  const v2Reader = (await fetch(`${v2Origin}/api/event`, { signal: v2EventsController.signal })).body.getReader();
  const v2RunningEvent = nextEvent(v2Reader, (event) => event.type === 'session.execution.started' && event.data.sessionID === v2Session.id);
  const admitted = await v2Api.session.prompt({ sessionID: v2Session.id, text: 'Validate V2 contract' });
  assert(admitted.type === 'user' && admitted.sessionID === v2Session.id && admitted.payload.text === 'Validate V2 contract', 'V2 prompt must return the admitted input through the SDK');
  assert((await v2RunningEvent).location.directory === v2Directory, 'V2 session events must use their session directory');
  v2EventsController.abort();
  const idempotentId = 'msg_000000000000abcdefghijklmn';
  const pendingFirst = await v2Api.session.prompt({ sessionID: v2Session.id, id: idempotentId, text: 'Idempotent probe', resume: false });
  const pendingDuplicate = await v2Api.session.prompt({ sessionID: v2Session.id, id: idempotentId, text: 'Idempotent probe', resume: false });
  assert(pendingFirst.id === idempotentId && pendingDuplicate.id === idempotentId, 'V2 prompt admission must return the same ID for a retry');
  const pendingInbox = await v2Api.session.inbox.list({ sessionID: v2Session.id });
  assert(pendingInbox.filter((item) => item.id === idempotentId).length === 1, 'V2 prompt retry must not add a second inbox item');
  await v2Api.session.inbox.cancel({ sessionID: v2Session.id, inboxID: idempotentId });
  const readmitted = await v2Api.session.prompt({ sessionID: v2Session.id, id: idempotentId, text: 'Idempotent probe', resume: false });
  assert(readmitted.id === idempotentId, 'A cancelled ID is readmitted; the app must never replay it automatically');
  await v2Api.session.inbox.cancel({ sessionID: v2Session.id, inboxID: idempotentId });
  await sleep(900);
  const v2Messages = (await v2request(`/api/session/${v2Session.id}/message`)).data;
  assert(v2Messages.some((message) => message.id === admitted.id && message.type === 'user'), 'V2 prompt admission must identify the stored user message');
  const v2Newest = await v2request(`/api/session/${v2Session.id}/message?limit=1&order=desc`);
  assert(v2Newest.data[0].id === v2Messages[0].id && v2Newest.cursor.next, 'V2 newest-first pagination failed');
  const v2Older = await v2request(`/api/session/${v2Session.id}/message?limit=1&cursor=${encodeURIComponent(v2Newest.cursor.next)}`);
  assert(v2Older.data[0].id === v2Messages[1].id, 'V2 cursor must preserve descending order');
  const invalidCursorOrder = await fetch(`${v2Origin}/api/session/${v2Session.id}/message?cursor=${encodeURIComponent(v2Newest.cursor.next)}&order=desc`);
  assert(invalidCursorOrder.status === 400, 'V2 rejects explicit order together with a cursor');
  const v2Assistant = v2Messages.find((message) => message.type === 'assistant');
  assert(v2Assistant.tokens.input === 1200 && v2Assistant.tokens.cache.read === 800 && v2Assistant.tokens.output === 240, 'V2 assistant usage missing');
  assert(v2Assistant.cost > 0, 'V2 assistant cost missing');
  const v2Listed = (await v2request('/api/session')).data.find((entry) => entry.id === v2Session.id);
  assert(v2Listed.tokens.input === 1200 && v2Listed.cost > 0, 'V2 session usage did not accumulate');
  assert(v2Listed.model?.id === 'openai/gpt-4.1-mini', 'V2 session list dropped the model');
  assert(v2Listed.time.idle !== undefined && v2Listed.time.viewed === undefined, 'V2 completed sessions must start unread');
  const viewEventsController = new AbortController();
  const viewReader = (await fetch(`${v2Origin}/api/event`, { signal: viewEventsController.signal })).body.getReader();
  const viewedEvent = nextEvent(viewReader, (event) => event.type === 'session.viewed' && event.data.sessionID === v2Session.id);
  await v2Api.session.view({ sessionID: v2Session.id, idle: v2Listed.time.idle });
  assert((await viewedEvent).data.idle === v2Listed.time.idle, 'V2 view must report the idle watermark');
  viewEventsController.abort();
  const viewedListed = (await v2request('/api/session')).data.find((entry) => entry.id === v2Session.id);
  assert(viewedListed.time.viewed === v2Listed.time.idle, 'V2 view must advance the viewed watermark');
  assert((await v2request('/api/skill')).data.some((skill) => skill.id === 'opencode' && skill.description), 'V2 skill discovery missing');
  const catalog = (await v2request('/api/agent')).data;
  assert(catalog.filter((agent) => agent.mode !== 'subagent' && !agent.hidden).map((agent) => agent.id).join(',') === 'build,plan', 'V2 primary catalog must exclude subagents and hidden maintenance agents');
  const projectDirectory = '/workspace/demo-project';
  const mdCommandPath = `${projectDirectory}/.opencode/commands/md-test.md`;
  await v2request(`/api/experimental/fs/write?path=${encodeURIComponent(mdCommandPath)}&location[directory]=${encodeURIComponent(projectDirectory)}`, { method: 'POST', body: '---\ndescription: Markdown command\n---\n\nMarkdown $ARGUMENTS.\n', headers: { 'Content-Type': 'text/plain' } });
  assert((await v2request(`/api/command?location[directory]=${encodeURIComponent(projectDirectory)}`)).data.some((command) => command.name === 'md-test' && command.description === 'Markdown command'), 'V2 Markdown command discovery missing');
  const mdAgentPath = `${projectDirectory}/.opencode/agents/md-agent.md`;
  await v2request(`/api/experimental/fs/write?path=${encodeURIComponent(mdAgentPath)}&location[directory]=${encodeURIComponent(projectDirectory)}`, { method: 'POST', body: '---\ndescription: Markdown agent\nmode: subagent\nmodel: openai/openai/gpt-4.1-mini#fast\n---\n\nReview safely.\n', headers: { 'Content-Type': 'text/plain' } });
  assert((await v2request(`/api/agent?location[directory]=${encodeURIComponent(projectDirectory)}`)).data.some((agent) => agent.id === 'md-agent' && agent.description === 'Markdown agent' && agent.system === 'Review safely.' && agent.model?.providerID === 'openai' && agent.model.id === 'openai/gpt-4.1-mini' && agent.model.variant === 'fast'), 'V2 Markdown agent discovery missing');
  const found = await v2request(`/api/shell?location[directory]=${encodeURIComponent(projectDirectory)}`, json('POST', { command: `find '${projectDirectory}/.opencode/agents' -name '*.md' -type f`, cwd: projectDirectory }));
  const foundInfo = await v2request(`/api/shell/${found.data.id}?location[directory]=${encodeURIComponent(projectDirectory)}`);
  const foundOutput = await v2request(`/api/shell/${found.data.id}/output?location[directory]=${encodeURIComponent(projectDirectory)}`);
  assert(foundInfo.data.status === 'exited' && foundOutput.data.output.includes('md-agent.md'), 'Fake shell find must expose Markdown agents');

  assert((await v2request('/api/reference')).data.some((reference) => reference.name === 'docs' && reference.path === 'README.md'), 'V2 reference discovery missing');

  // A first page must never look like the complete workspace list.
  const pageDirectory = '/workspace/pagination-project';
  for (const title of ['Page one', 'Page two', 'Page three']) await v2request('/api/session', json('POST', { title, location: { directory: pageDirectory } }));
  const pagePath = `/api/session?directory=${encodeURIComponent(pageDirectory)}`;
  await v2request('/__control/session-page', json('POST', { size: 2 }));
  const firstPage = await v2request(pagePath);
  assert(firstPage.data.length === 2 && firstPage.cursor.next, 'Session listing must return one cursor page, not the whole list');
  const secondPage = await v2request(`${pagePath}&cursor=${encodeURIComponent(firstPage.cursor.next)}`);
  assert(secondPage.data.length === 1 && secondPage.cursor.next === null, 'Session cursor must reach the final page');
  assert(!secondPage.data.some((entry) => firstPage.data.some((first) => first.id === entry.id)), 'Session pages must not repeat entries');
  assert((await v2request('/__control/session-page')).data.size === 2, 'Session page size must be reported for tests');
  await v2request('/__control/session-page', json('POST', {}));
  assert((await v2request(pagePath)).data.length === 3, 'Default session page size must restore the full list');

  const statsRange = { from: v2Assistant.time.created, to: v2Assistant.time.created + 1 };
  const stats = await v2Api.experimental.session.stats({ ...statsRange, project: v2Session.projectID, tools: 'none' });
  assert(stats.sessions >= 1 && stats.tokens.input >= v2Assistant.tokens.input && stats.cost >= v2Assistant.cost, 'V2 range stats must include completed usage');
  const unrelatedStats = await v2Api.experimental.session.stats({ ...statsRange, project: 'unrelated-project', tools: 'none' });
  assert(unrelatedStats.sessions === 0 && unrelatedStats.cost === 0, 'V2 range stats must respect project scope');
  const fork = await v2Api.session.fork({ sessionID: v2Session.id, before: v2Assistant.id });
  assert(fork.parentID === v2Session.id, 'Native fork must retain parent identity');
  assert(!(await v2Api.message.list({ sessionID: fork.id })).data.some((entry) => entry.id === v2Assistant.id), 'Native fork before cursor must exclude the cursor');
  const user = (await v2Api.message.list({ sessionID: v2Session.id })).data.find((entry) => entry.type === 'user');
  assert((await v2Api.session.revert.stage({ sessionID: v2Session.id, messageID: user.id })).messageID === user.id, 'Native revert stage missing');
  await v2Api.session.revert.clear({ sessionID: v2Session.id });
  assert(!(await v2Api.session.get({ sessionID: v2Session.id })).revert, 'Native revert clear missing');

  const shellText = 'Context @src/demo.ts @general @opencode';
  const contextPrompt = await v2Api.session.prompt({
    sessionID: v2Session.id,
    text: shellText,
    agents: [{ name: 'general', mention: { start: 22, end: 30, text: '@general' } }],
    skills: [{ id: 'opencode', mention: { start: 31, end: 40, text: '@opencode' } }],
    files: [{ uri: 'file:///workspace/demo-project/src/demo.ts', name: 'src/demo.ts', mention: { start: 8, end: 21, text: '@src/demo.ts' } }],
  });
  assert(contextPrompt.payload.agents?.[0]?.name === 'general', 'V2 prompt must preserve agent mentions');
  assert(contextPrompt.payload.skills?.[0]?.id === 'opencode', 'V2 prompt must preserve skill mentions');
  assert(contextPrompt.payload.files?.[0]?.mention?.text === '@src/demo.ts', 'V2 prompt must preserve file mentions');

  await v2request(`/api/session/${v2Session.id}/shell`, json('POST', { command: 'echo prompt-context' }));
  const shellRecord = (await v2request(`/api/session/${v2Session.id}/message`)).data.find((message) => message.type === 'shell');
  assert(shellRecord?.command === 'echo prompt-context', 'V2 shell command missing from the timeline');
  assert(shellRecord?.output?.output === 'ran: echo prompt-context', 'V2 shell output missing from the timeline');

  // Session instruction entries back the adapter's `system` prompt mapping.
  const instructionPath = `/api/experimental/session/${v2Session.id}/instructions/entries/opencode-mobile.chat-preferences`;
  await v2request(instructionPath, json('PUT', { value: 'prefer brief answers' }));
  const instructions = (await v2request(`/api/experimental/session/${v2Session.id}/instructions/entries`)).data;
  assert(instructions.some((entry) => entry.key === 'opencode-mobile.chat-preferences' && entry.value === 'prefer brief answers'), 'V2 instruction entry was not stored');
  await v2request(instructionPath, { method: 'DELETE' });
  assert((await v2request(`/api/experimental/session/${v2Session.id}/instructions/entries`)).data.length === 0, 'V2 instruction entry was not removed');
  const missingInstruction = await fetch(`${v2Origin}/api/experimental/session/ses_missing/instructions/entries/x`, json('PUT', { value: 'x' }));
  assert(missingInstruction.status === 404, `V2 instruction put for a missing session returned ${missingInstruction.status}`);

  await fetch(`${v2Origin}/__control/reset`, json('POST', { scenario: 'inbox' }));
  const busyRevertSession = await v2Api.session.create({ title: 'Busy revert contract' });
  const busyRevertPrompt = await v2Api.session.prompt({ sessionID: busyRevertSession.id, text: 'Keep this session busy' });
  const busyRevert = await fetch(`${v2Origin}/api/session/${busyRevertSession.id}/revert/stage`, json('POST', { messageID: busyRevertPrompt.id }));
  assert(busyRevert.status === 409, 'V2 must reject a revert staged while the session is busy');
  await v2Api.session.interrupt({ sessionID: busyRevertSession.id });
  await v2Api.session.wait({ sessionID: busyRevertSession.id });
  assert((await v2Api.session.revert.stage({ sessionID: busyRevertSession.id, messageID: busyRevertPrompt.id })).messageID === busyRevertPrompt.id, 'V2 revert must stage after the session settles');
  await v2Api.session.revert.clear({ sessionID: busyRevertSession.id });
  const inboxSession = await v2Api.session.create({ title: 'Inbox contract' });
  await v2Api.session.prompt({ sessionID: inboxSession.id, text: 'Initial response' });
  const steered = await v2Api.session.prompt({ sessionID: inboxSession.id, text: 'Steering hint', delivery: 'steer' });
  const queued = await v2Api.session.prompt({ sessionID: inboxSession.id, text: 'Later turn', delivery: 'queue', files: [{ uri: 'data:text/plain;base64,aGVsbG8=', name: 'notes.txt' }] });
  assert((await v2Api.session.inbox.list({ sessionID: inboxSession.id })).length === 2, 'Inbox must retain both delivery modes');
  assert(!(await v2Api.message.list({ sessionID: inboxSession.id })).data.some((item) => item.id === queued.id), 'Pending prompt must not enter the transcript before delivery');
  await fetch(`${v2Origin}/__control/inbox`, json('POST', { sessionID: inboxSession.id, action: 'step' }));
  assert((await v2Api.message.list({ sessionID: inboxSession.id })).data.some((item) => item.id === steered.id), 'Steer must enter at the next step');
  assert((await v2Api.session.inbox.list({ sessionID: inboxSession.id }))[0].id === queued.id, 'Append must wait for a later turn');
  await fetch(`${v2Origin}/__control/inbox`, json('POST', { sessionID: inboxSession.id, action: 'complete' }));
  const deliveredFile = (await v2Api.message.list({ sessionID: inboxSession.id })).data.find((item) => item.id === queued.id).files[0];
  assert(deliveredFile.data === 'aGVsbG8=' && deliveredFile.name === 'notes.txt', 'Inbox delivery must preserve attachment bytes');
  const cancelled = await v2Api.session.prompt({ sessionID: inboxSession.id, text: 'Cancel this', delivery: 'queue' });
  await v2Api.session.inbox.update({ sessionID: inboxSession.id, inboxID: cancelled.id, delivery: 'steer' });
  assert((await v2Api.session.inbox.list({ sessionID: inboxSession.id }))[0].delivery === 'steer', 'Inbox update must change delivery');
  await v2Api.session.inbox.cancel({ sessionID: inboxSession.id, inboxID: cancelled.id });
  assert((await v2Api.session.inbox.list({ sessionID: inboxSession.id })).length === 0, 'Cancellation must remove the pending item');
  const quoted = await v2Api.session.prompt({ sessionID: inboxSession.id, text: 'Quoted contract', metadata: { displayText: 'Quoted contract', comments: [{ type: 'quote', text: 'earlier' }] } });
  assert(quoted.payload.metadata?.comments?.[0]?.text === 'earlier', 'Prompt metadata must round-trip');
  await v2Api.session.update({ sessionID: inboxSession.id, archived: true });
  assert((await v2Api.session.get({ sessionID: inboxSession.id })).time.archived, 'Archive must set time.archived');
  assert(!(await v2Api.session.list({ archived: false })).data.some((item) => item.id === inboxSession.id), 'Active list must exclude archived sessions');
  assert((await v2Api.session.list({ archived: true, parentID: null })).data.some((item) => item.id === inboxSession.id), 'Archived list must include archived roots');
  await v2Api.session.update({ sessionID: inboxSession.id, archived: false });
  const unattendedRules = [{ action: '*', resource: '*', effect: 'allow' }];
  await v2Api.session.update({ sessionID: inboxSession.id, permissions: unattendedRules, metadata: { baseline: true } });
  const unattendedSession = await v2Api.session.get({ sessionID: inboxSession.id });
  assert(unattendedSession.permissions?.[0]?.effect === 'allow', 'Session update must replace permissions');
  assert(unattendedSession.metadata?.baseline === true, 'Session update must replace metadata');
  const createdUnattended = await v2Api.session.create({
    id: 'ses_created_fixture', title: 'Atomic create contract', agent: 'plan', model: { providerID: 'openai', id: 'gpt-4.1-mini' },
    permissions: unattendedRules, metadata: { version: 1, sessionID: 'ses_created_fixture', permissions: [] },
  });
  assert(createdUnattended.id === 'ses_created_fixture', 'Session create must honor a client-supplied ID');
  assert(createdUnattended.agent === 'plan' && createdUnattended.model?.id === 'gpt-4.1-mini', 'Session create must apply staged agent and model');
  assert(createdUnattended.permissions?.[0]?.effect === 'allow', 'Session create must apply staged permissions');
  assert(createdUnattended.metadata?.sessionID === 'ses_created_fixture', 'Session create must apply staged metadata');
  const movedSession = await v2Api.session.create({ title: 'Move contract', location: { directory: '/workspace/demo' } });
  await v2Api.session.move({ sessionID: movedSession.id, directory: '/workspace/secondary-project' });
  assert((await v2Api.session.get({ sessionID: movedSession.id })).location.directory === '/workspace/secondary-project', 'Move must update the session location');

  // --- Device-authenticated connector management ---------------------------
  await v2request('/__control/device', json('POST', { device_id: 'device-smoke', device_secret: 'device-secret-smoke' }));
  const deviceHeaders = { Authorization: `Basic ${Buffer.from('device-smoke:device-secret-smoke').toString('base64')}` };
  const deviceJson = (method, body) => ({ method, headers: { ...deviceHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert((await fetch(`${v2Origin}/_cloudlink/services`)).status === 401, 'Management must require a device credential');
  assert((await fetch(`${v2Origin}/_cloudlink/services`, { headers: { Authorization: `Basic ${Buffer.from('device-smoke:wrong').toString('base64')}` } })).status === 401, 'Management must reject a wrong device secret');
  assert((await v2request('/_cloudlink/services', { headers: deviceHeaders })).services.length === 0, 'Service list must start empty');

  // api 2 reports the port pool and stamps the version header.
  const versionResponse = await fetch(`${v2Origin}/_cloudlink/version`, { headers: deviceHeaders });
  assert(versionResponse.status === 200, 'Version endpoint must answer an authenticated device');
  assert(versionResponse.headers.get('x-cloudlink-connector-version') === '0.1.14', 'Version header must identify the connector');
  const version = await versionResponse.json();
  assert(version.version === '0.1.14' && version.api === 2, 'Version must report the management API revision');
  assert(JSON.stringify(version.service_ports) === JSON.stringify([8443, 2053, 2083, 2087, 2096]), 'Version must report the service port pool');
  assert((await fetch(`${v2Origin}/_cloudlink/version`)).status === 401, 'Version must require a device credential');
  assert((await fetch(`${v2Origin}/_cloudlink/services/noport`, deviceJson('PUT', { path: '/noport', target: '127.0.0.1:3000' }))).status === 400, 'api 2 must require a port');

  const createdService = await fetch(`${v2Origin}/_cloudlink/services/api`, deviceJson('PUT', { name: 'API', port: 8443, path: '/test/api/', target: '127.0.0.1:3000', enabled: false, access: 'private', strip_prefix: true }));
  assert(createdService.status === 201, `Service create must return 201, got ${createdService.status}`);
  assert((await createdService.json()).service.path === '/test/api', 'Service create must return the canonical path');
  const replacedService = await fetch(`${v2Origin}/_cloudlink/services/api`, deviceJson('PUT', { port: 8443, path: '/test/api', target: '127.0.0.1:3001' }));
  assert(replacedService.status === 200, 'Service replace must return 200');
  assert((await replacedService.json()).service.target === '127.0.0.1:3001', 'Service replace must return the stored target');
  assert((await fetch(`${v2Origin}/_cloudlink/services/other`, deviceJson('PUT', { port: 8443, path: '/test/api', target: '127.0.0.1:3002' }))).status === 400, 'Duplicate port/path pairs must be rejected');
  assert((await fetch(`${v2Origin}/_cloudlink/services/other`, deviceJson('PUT', { port: 8443, path: '/other', target: '10.0.0.1:3000' }))).status === 400, 'Non-loopback targets must be rejected');
  assert((await fetch(`${v2Origin}/_cloudlink/services/other`, deviceJson('PUT', { port: 9999, path: '/other', target: '127.0.0.1:3000' }))).status === 400, 'Ports outside the pool must be rejected');
  assert((await fetch(`${v2Origin}/_cloudlink/services/other`, json('PUT', { port: 8443, path: '/other', target: '127.0.0.1:3000' }))).status === 401, 'Management must reject an anonymous write');

  // A root service owns its port; path services share 8443 but never a port
  // that already has a root service.
  const rootService = await fetch(`${v2Origin}/_cloudlink/services/site`, deviceJson('PUT', { port: 2053, path: null, target: '127.0.0.1:4000' }));
  assert(rootService.status === 201, 'Root service create must return 201');
  const rootBody = (await rootService.json()).service;
  assert(rootBody.path === null && rootBody.port === 2053, 'Root service must store a null path and its port');
  assert((await fetch(`${v2Origin}/_cloudlink/services/mixed`, deviceJson('PUT', { port: 2053, path: '/mixed', target: '127.0.0.1:4001' }))).status === 400, 'A port cannot mix root and path services');
  assert((await fetch(`${v2Origin}/_cloudlink/services/second`, deviceJson('PUT', { port: 2053, path: null, target: '127.0.0.1:4002' }))).status === 400, 'Two root services cannot share a port');
  const sharedPath = await fetch(`${v2Origin}/_cloudlink/services/shared`, deviceJson('PUT', { port: 8443, path: '/shared', target: '127.0.0.1:4003' }));
  assert(sharedPath.status === 201, 'Path services may share a port');
  assert((await v2request('/_cloudlink/services', { headers: deviceHeaders })).services.length === 3, 'Service list must reflect every write');
  assert((await fetch(`${v2Origin}/_cloudlink/services/missing`, { method: 'DELETE', headers: deviceHeaders })).status === 404, 'Deleting an unknown service must return 404');
  assert((await fetch(`${v2Origin}/_cloudlink/services/api`, { method: 'DELETE', headers: deviceHeaders })).status === 204, 'Deleting a service must return 204');

  // Revision 4 (connector 0.20.0) adds the `service-access-v1` capability, the
  // connector clock, access policies and revocation. The release string is
  // only documentation: a pre-0.20.0 connector simply lacks the capability.
  await v2request('/__control/connector-api', json('POST', { api: 4 }));
  const accessVersion = await (await fetch(`${v2Origin}/_cloudlink/version`, { headers: deviceHeaders })).json();
  assert(accessVersion.api === 4 && accessVersion.version === '0.20.0', 'api 4 must report the access-capable release');
  assert(JSON.stringify(accessVersion.capabilities) === JSON.stringify(['service-access-v1']), 'api 4 must advertise the service access capability');
  const accessList = await v2request('/_cloudlink/services', { headers: deviceHeaders });
  assert(typeof accessList.server_time === 'number' && accessList.server_time > 0, 'Service list must carry the connector clock');
  const deadline = accessList.server_time + 3600;

  const shareCreate = await fetch(`${v2Origin}/_cloudlink/services/share`, deviceJson('PUT', { port: 2083, path: null, target: '127.0.0.1:4000', enabled: true, access: 'public', strip_prefix: true, access_policy: { mode: 'public', expires_at: deadline } }));
  assert(shareCreate.status === 201, `Public share create must return 201, got ${shareCreate.status}`);
  const share = (await shareCreate.json()).service;
  assert(share.access === 'public' && share.access_policy.mode === 'public', 'A public share must project access=public and store the real mode');
  assert(share.access_policy.expires_at === deadline && share.access_policy.expired === false, 'A public share must store the absolute deadline');
  assert(typeof share.access_policy.share_token === 'string' && share.access_policy.share_token.length > 0, 'A public share must mint a share token');
  assert(!('password' in share.access_policy), 'A policy response must never carry a password');

  const passwordCreate = await fetch(`${v2Origin}/_cloudlink/services/vault`, deviceJson('PUT', { port: 2087, path: null, target: '127.0.0.1:4001', enabled: true, access: 'public', strip_prefix: true, access_policy: { mode: 'password', expires_at: deadline, password: 'correct horse battery staple' } }));
  assert(passwordCreate.status === 201, `Password share create must return 201, got ${passwordCreate.status}`);
  const vault = (await passwordCreate.json()).service;
  assert(vault.access_policy.password_set === true && !('password' in vault.access_policy), 'A stored password must only be reported as set');
  const keepPassword = await fetch(`${v2Origin}/_cloudlink/services/vault`, deviceJson('PUT', { port: 2087, path: null, target: '127.0.0.1:4001', enabled: true, access: 'public', strip_prefix: true, access_policy: { mode: 'password', expires_at: deadline } }));
  assert(keepPassword.status === 200, 'Omitting the password must keep the stored one');
  assert((await keepPassword.json()).service.access_policy.password_set === true, 'The password must survive an edit that omits it');

  // An older client's full-service PUT would clear the protection: refuse it.
  const downgrade = await fetch(`${v2Origin}/_cloudlink/services/share`, deviceJson('PUT', { port: 2083, path: null, target: '127.0.0.1:4000', enabled: true, access: 'public', strip_prefix: true }));
  assert(downgrade.status === 409, 'A legacy PUT on a protected service must be rejected');
  assert((await downgrade.json()).error === 'connector_update_required', 'The 409 must carry the stable update code');

  const revokeResponse = await fetch(`${v2Origin}/_cloudlink/services/share/revoke`, { method: 'POST', headers: deviceHeaders });
  assert(revokeResponse.status === 200, 'Revoke must return 200');
  const revokedShare = (await revokeResponse.json()).service;
  assert(revokedShare.access_policy.mode === 'private' && revokedShare.access_policy.share_token === null && revokedShare.access_policy.password_set === false, 'Revoke must clear the share');
  assert(revokedShare.enabled === true, 'Revoke must keep the service enabled');
  const secondRevoke = await fetch(`${v2Origin}/_cloudlink/services/share/revoke`, { method: 'POST', headers: deviceHeaders });
  assert(secondRevoke.status === 200 && (await secondRevoke.json()).service.access_policy.mode === 'private', 'Revoke must be idempotent');
  assert((await fetch(`${v2Origin}/_cloudlink/services/vault/revoke`, { method: 'POST', headers: deviceHeaders })).status === 200, 'Revoke must work on a password share');
  const afterRevoke = await v2request('/_cloudlink/services', { headers: deviceHeaders });
  assert(!JSON.stringify(afterRevoke).includes('correct horse battery staple'), 'The password must never be readable back');

  // A pre-0.20.0 connector keeps the bare contract: no capability, no clock,
  // and no policy on the wire.
  await v2request('/__control/connector-api', json('POST', { api: 3 }));
  const preAccessVersion = await (await fetch(`${v2Origin}/_cloudlink/version`, { headers: deviceHeaders })).json();
  assert(preAccessVersion.version === '0.19.9' && preAccessVersion.capabilities === undefined, 'A pre-0.20.0 connector must not advertise the capability');
  const preAccessList = await v2request('/_cloudlink/services', { headers: deviceHeaders });
  assert(preAccessList.server_time === undefined, 'A pre-revision-4 list must keep the bare services shape');
  assert(!('access_policy' in preAccessList.services.find((service) => service.id === 'vault')), 'A legacy list must never expose a policy');
  await v2request('/__control/connector-api', json('POST', { api: 2 }));

  // api 1 keeps the legacy shape: no port pool, port-less PUT bodies.
  await v2request('/__control/reset', json('POST', { scenario: 'happy-path' }));
  await v2request('/__control/device', json('POST', { device_id: 'device-smoke', device_secret: 'device-secret-smoke' }));
  await v2request('/__control/connector-api', json('POST', { api: 1 }));
  const legacyVersion = await (await fetch(`${v2Origin}/_cloudlink/version`, { headers: deviceHeaders })).json();
  assert(legacyVersion.api === 1 && legacyVersion.service_ports === undefined, 'api 1 must omit the service port pool');
  const legacyCreate = await fetch(`${v2Origin}/_cloudlink/services/legacy`, deviceJson('PUT', { path: '/legacy', target: '127.0.0.1:3000' }));
  assert(legacyCreate.status === 201, 'api 1 must accept a port-less PUT body');
  const legacyService = (await legacyCreate.json()).service;
  assert(legacyService.port === undefined && legacyService.path === '/legacy', 'api 1 must store only the legacy fields');
  assert((await fetch(`${v2Origin}/_cloudlink/services/root`, deviceJson('PUT', { target: '127.0.0.1:3000' }))).status === 400, 'api 1 must require a path');
  assert((await v2request('/_cloudlink/services', { headers: deviceHeaders })).services.length === 1, 'Legacy service list must reflect the write');
  await v2request('/__control/connector-api', json('POST', { api: 2 }));

  await v2request('/__control/reset', json('POST', { scenario: 'reasoning-variants' }));
  const variantModel = (await v2request('/api/model')).data.find((model) => model.id === 'deepseek-v4.1-flash-free');
  assert(JSON.stringify(variantModel?.variants.map(({ id }) => id)) === JSON.stringify(['low', 'high', 'max']), 'Reasoning variant fixture missing server variants');
  const variantSession = (await v2request('/api/session', json('POST', { title: 'Variant contract' }))).data;
  await v2request(`/api/session/${variantSession.id}/model`, json('POST', { model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'max' } }));
  const variantState = await v2request('/__control/state');
  assert(variantState.sessions[0].model.variant === 'max', 'V2 session model switch must retain the selected variant');
  await v2request('/__control/reset', json('POST', { scenario: 'happy-path' }));

  // Optional gateway-header gate covers REST and SSE. The fake server records
  // which paths carried the configured header names.
  await v2request('/__control/headers', json('POST', { required: { 'CF-Access-Client-Id': 'v2-client', 'CF-Access-Client-Secret': 'v2-secret' } }));
  assert((await fetch(`${v2Origin}/api/info`)).status === 401, 'V2 without gateway headers must be rejected');
  const v2Gateway = OpenCode.make({ baseUrl: v2Origin, headers: { 'CF-Access-Client-Id': 'v2-client', 'CF-Access-Client-Secret': 'v2-secret' } });
  const gatedFiles = await v2Gateway.file.list({ location: { directory: '/workspace/demo-project' }, path: 'src' });
  assert(gatedFiles.data.some((entry) => entry.path === 'src/demo.ts'), 'V2 SDK must send gateway headers');
  const gatedEvents = new AbortController();
  const gatedResponse = await fetch(`${v2Origin}/api/event`, {
    headers: { 'CF-Access-Client-Id': 'v2-client', 'CF-Access-Client-Secret': 'v2-secret' }, signal: gatedEvents.signal,
  });
  assert(gatedResponse.ok, 'V2 SSE must accept gateway headers');
  const gatedReader = gatedResponse.body.getReader();
  assert((await nextEvent(gatedReader, (event) => event.type === 'server.connected')).type === 'server.connected', 'V2 SSE must stream after gateway authentication');
  gatedEvents.abort();
  const headerState = await v2request('/__control/headers');
  assert(headerState.data.received['CF-Access-Client-Id'] === 'v2-client' && headerState.data.paths.includes('/api/event'), 'V2 header evidence missing');
  await v2request('/__control/headers', json('POST', { required: {} }));

  console.log('Fake OpenCode 1.18.3 server self-test passed.');
  console.log('Fake OpenCode 2.0 server self-test passed.');
} finally {
  server.kill('SIGTERM');
  v2Server?.kill('SIGTERM');
}
