import { expect, test } from './helpers/fixtures.mjs';
import { getFreePort, spawnV2Server, waitForServer, goToTab, openChatLibrary, ensureConnectionSection, closeSettingsOverlay, sendPrompt, addConnection } from './helpers/flows.mjs';

const directory = '/workspace/demo-project';
let servers;
test.beforeEach(async ({ page, request }, info) => {
  const names = info.title.includes('single-server') ? ['MacBook Pro'] : ['MacBook Pro', 'Build server'];
  servers = await Promise.all(names.map(async (name) => {
    const port = await getFreePort();
    const process = spawnV2Server(port, info.title.includes('colliding approvals') ? 'permission' : 'happy-path');
    const serverUrl = `http://127.0.0.1:${port}`;
    await waitForServer(request, `${serverUrl}/api/info`);
    const response = await request.post(`${serverUrl}/api/session`, { data: { title: `Chat on ${name}`, location: { directory } } });
    const { data: session } = await response.json();
    return { name, process, serverUrl, session };
  }));
  if (servers.length > 1) expect(servers[0].session.id).toBe(servers[1].session.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(({ servers, directory }) => {
    if (localStorage.getItem('opencode-mobile.workspaces')) return;
    const connections = servers.map(({ name, serverUrl }) => ({
      id: btoa(`${serverUrl}\n`).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''),
      name, settings: { serverUrl, username: '', directory: '' }, enabled: true, preferences: { autoApprove: false }, projects: [directory],
    }));
    localStorage.setItem('opencode-mobile.onboarding-version', JSON.stringify({ version: 1 }));
    localStorage.setItem('opencode-mobile.connection-profiles', JSON.stringify(servers.map(({ name, serverUrl }, index) => ({ id: `server-${index}`, name, serverUrl, username: '' }))));
    localStorage.setItem('opencode-mobile.workspaces', JSON.stringify({ version: 1, connections, focus: { connectionId: connections[0].id, projectPath: directory } }));
  }, { servers: servers.map(({ name, serverUrl }) => ({ name, serverUrl })), directory });
  await page.goto('/');
  await expect(page.getByPlaceholder('Message OpenCode')).toBeVisible({ timeout: 30000 });
});
test.afterEach(() => { for (const server of servers ?? []) server.process.kill('SIGTERM'); });

async function openChat(page, name) {
  await goToTab(page, 'Chat');
  await openChatLibrary(page);
  await page.getByRole('button', { name: `Open Chat on ${name}, ${name}, ${directory}` }).click();
  await expect(page.getByTestId('chat-library')).not.toBeVisible();
}
async function choose(page, trigger, name) {
  await page.getByTestId(trigger).click();
  const label = typeof name === 'string'
    ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: |$)`)
    : name;
  await page.getByRole('radio', { name: label }).or(page.getByRole('option', { name: label })).last().click();
}

async function filterChatServer(page, name) {
  await page.getByTestId('chat-filters-button').click();
  const filters = page.getByTestId('conversation-filters');
  await filters.getByTestId('chat-scope-server').click();
  await page.getByTestId('chat-scope-server-options').getByRole('radio', { name, exact: true }).click();
  await filters.getByTestId('chat-apply-filters').click();
}

test('V2 mixes colliding chats, filters without navigation, and retains each draft @smoke', async ({ page }) => {
  await openChat(page, 'MacBook Pro');
  await page.getByPlaceholder('Message OpenCode').fill('Draft on A');
  await openChatLibrary(page);
  const library = page.getByTestId('chat-library');
  await expect(library.getByRole('button', { name: /Open Chat on MacBook Pro, MacBook Pro/ })).toBeVisible();
  await expect(library.getByRole('button', { name: /Open Chat on Build server, Build server/ })).toBeVisible();
  await expect(library.getByText('Archived', { exact: true })).toHaveCount(0);
  await page.getByTestId('chat-filters-button').click();
  const filters = page.getByTestId('conversation-filters');
  await expect(filters.getByRole('switch')).toHaveCount(2);
  await expect(filters.getByTestId('chat-show-subagents')).not.toBeChecked();
  await filters.getByTestId('chat-scope-server').click();
  await page.getByTestId('chat-scope-server-options').getByRole('radio', { name: 'Build server', exact: true }).click();
  await filters.getByTestId('chat-apply-filters').click();
  await expect(library.getByRole('button', { name: /^Open Chat on MacBook/ })).toHaveCount(0);
  await expect(library.getByRole('button', { name: /^Open Chat on Build server,/ })).toBeVisible();
  await filterChatServer(page, 'All servers');
  await library.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByTestId('chat-workspace-context')).toContainText('Chat on MacBook Pro');
  await openChatLibrary(page);
  await library.getByRole('button', { name: /^Open Chat on Build server,/ }).click();
  await expect(library).not.toBeVisible();
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('');
  await page.getByPlaceholder('Message OpenCode').fill('Draft on B');
  await openChat(page, 'MacBook Pro');
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('Draft on A');
  await openChat(page, 'Build server');
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('Draft on B');
  await page.reload();
  await expect(page.getByPlaceholder('Message OpenCode')).toBeVisible({ timeout: 30000 });
  await openChatLibrary(page);
  await expect(library.getByRole('button', { name: /^Open Chat on MacBook/ })).toBeVisible();
  await expect(library.getByRole('button', { name: /^Open Chat on Build server/ })).toBeVisible();
});

test('V2 sends a new draft to the selected server and project', async ({ page, request }) => {
  const sessions = async (index) => (await (await request.get(`${servers[index].serverUrl}/api/session?directory=${encodeURIComponent(directory)}`)).json()).data;
  const beforeA = await sessions(0);
  const beforeB = await sessions(1);
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  const draft = page.getByTestId('new-chat-draft');
  await expect(draft).toBeVisible();
  await expect(draft.getByTestId('new-chat-server-picker')).toContainText('MacBook Pro');
  await expect(draft.getByTestId('new-chat-project-picker')).toContainText('demo-project');
  await expect(draft.getByTestId('new-chat-workspace-picker')).toContainText('Main');
  await draft.getByTestId('chat-prompt-input').fill('Created on Build server from New chat');
  await choose(page, 'new-chat-server-picker', 'Build server');
  await expect(draft.getByTestId('new-chat-project-picker')).toContainText('Choose a project');
  await expect(draft.getByTestId('new-chat-send')).toBeDisabled();
  await choose(page, 'new-chat-project-picker', /^demo-project/);
  await goToTab(page, 'Mission Control');
  await goToTab(page, 'Chat');
  await expect(draft.getByTestId('chat-prompt-input')).toHaveValue('Created on Build server from New chat');
  await expect(draft.getByTestId('new-chat-server-picker')).toContainText('Build server');
  await goToTab(page, 'Settings');
  await ensureConnectionSection(page);
  await page.getByTestId('connection-row-server-1').click();
  await page.getByTestId('connection-disconnect-server-1').click();
  await expect(page.getByTestId('connection-connect-server-1')).toBeVisible();
  await closeSettingsOverlay(page);
  await goToTab(page, 'Chat');
  await expect(draft.getByTestId('new-chat-status')).toContainText('Build server disconnected.');
  await expect(draft.getByTestId('new-chat-project-picker')).toContainText('demo-project');
  await expect(draft.getByTestId('chat-prompt-input')).toHaveValue('Created on Build server from New chat');
  await expect(draft.getByTestId('new-chat-send')).toBeDisabled();
  await goToTab(page, 'Settings');
  await ensureConnectionSection(page);
  await page.getByTestId('connection-row-server-1').click();
  await page.getByTestId('connection-connect-server-1').click();
  await closeSettingsOverlay(page);
  await goToTab(page, 'Chat');
  await expect(draft.getByTestId('new-chat-send')).toBeEnabled({ timeout: 30_000 });
  expect((await sessions(0)).length).toBe(beforeA.length);
  expect((await sessions(1)).length).toBe(beforeB.length);
  await draft.getByTestId('new-chat-send').click();
  await expect(draft).not.toBeVisible();
  await expect(page.getByText(/Finished: Created on Build server from New chat/).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await sessions(1)).length).toBe(beforeB.length + 1);
  expect((await sessions(0)).length).toBe(beforeA.length);
  const created = (await sessions(1)).find((session) => !beforeB.some((existing) => existing.id === session.id));
  expect(created).toBeTruthy();
  const history = await (await request.get(`${servers[1].serverUrl}/api/session/${created.id}/message`)).json();
  expect(history.data.filter((entry) => entry.type === 'user')).toHaveLength(1);
  expect(history.data.some((entry) => (entry.content ?? []).some((part) => part.type === 'text' && part.text.startsWith('Finished: Created on Build server from New chat')))).toBe(true);
  await openChatLibrary(page);
  const library = page.getByTestId('chat-library');
  await expect(library.getByRole('button', { name: 'New chat', exact: true })).toBeVisible();
  await expect(library.getByTestId('chat-library-import')).toHaveCount(0);
  await library.getByRole('button', { name: 'Close', exact: true }).click();
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  await expect(draft).toBeVisible();
  await expect(page.getByTestId('chat-library')).not.toBeVisible();
  await page.keyboard.press('Escape');
  expect((await sessions(1)).length).toBe(beforeB.length + 1);
});

test('V2 creates a PTY on B while chat stays on A and retains its renderer', async ({ page, request }) => {
  await goToTab(page, 'Terminal');
  await page.getByTestId('terminal-create-button').click();
  await choose(page, 'terminal-server-picker', 'Build server');
  await expect(page.getByTestId('terminal-create-confirm')).toBeDisabled();
  await choose(page, 'terminal-project-picker', new RegExp('^demo-project'));
  await expect(page.getByText('Your chat stays on MacBook Pro / demo-project.')).toBeVisible();
  await page.getByTestId('terminal-create-confirm').click();
  await expect(page.getByTestId('terminal-selector')).toContainText('Build server');
  await expect(page.getByTestId('terminal-selector')).toContainText('Connected');
  const output = page.getByTestId('terminal-output');
  const input = page.getByRole('textbox', { name: 'Terminal input', exact: true });
  await output.click();
  await input.pressSequentially('echo owned-by-B'); await input.press('Enter');
  await expect(output.locator('.xterm-accessibility-tree')).toContainText('ran: echo owned-by-B');
  const records = async (index) => (await (await request.get(`${servers[index].serverUrl}/__control/terminal`)).json()).data;
  expect(await records(0)).toHaveLength(0);
  expect((await records(1))[0].input.join('')).toContain('echo owned-by-B');
  await goToTab(page, 'Chat');
  await expect(page.getByTestId('chat-workspace-context')).toContainText('Chat on MacBook Pro');
  await openChat(page, 'Build server'); await openChat(page, 'MacBook Pro');
  await goToTab(page, 'Terminal');
  await expect(output.locator('.xterm-accessibility-tree')).toContainText('ran: echo owned-by-B');
  expect((await records(1))[0].connections).toBe(1);
  await goToTab(page, 'Chat');
  await openChat(page, 'Build server');
  await page.getByPlaceholder('Message OpenCode').fill('Retain B while disconnected');
  await goToTab(page, 'Settings');
  await ensureConnectionSection(page);
  await page.getByTestId('connection-row-server-1').click();
  await page.getByTestId('connection-disconnect-server-1').click();
  await expect(page.getByTestId('connection-connect-server-1')).toBeVisible();
  await closeSettingsOverlay(page);
  await expect(page.getByTestId('settings-server-picker')).toHaveCount(0);
  await goToTab(page, 'Chat');
  await openChatLibrary(page);
  const disconnectedLibrary = page.getByTestId('chat-library');
  await disconnectedLibrary.getByTestId('chat-filters-button').click();
  await page.getByTestId('chat-scope-server').click();
  await expect(page.getByTestId('chat-scope-server-options').getByRole('radio', { name: 'Build server', exact: true })).toBeVisible();
  await page.getByTestId('chat-scope-server-options').getByRole('button', { name: 'Back' }).click();
  await page.getByTestId('conversation-filters').getByRole('button', { name: 'Back', exact: true }).click();
  await expect(disconnectedLibrary.getByRole('button', { name: /^Open Chat on Build server,/ })).toHaveCount(0);
  await disconnectedLibrary.getByRole('button', { name: 'Close', exact: true }).click();
  await openChat(page, 'MacBook Pro');
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('');
  await goToTab(page, 'Projects');
  await page.getByTestId('projects-workspace-project-button').click();
  const projectPicker = page.getByTestId('project-picker');
  await expect(projectPicker.getByText('Build server', { exact: true })).toHaveCount(0);
  await expect(projectPicker.getByText('Showing last synced projects', { exact: true })).toHaveCount(0);
  await projectPicker.getByRole('button', { name: 'Close', exact: true }).click();
  await goToTab(page, 'Settings');
  await ensureConnectionSection(page);
  await page.getByTestId('connection-row-server-1').click();
  await page.getByTestId('connection-connect-server-1').click();
  await closeSettingsOverlay(page);
  await expect(page.getByTestId('settings-server-picker')).toBeVisible({ timeout: 30_000 });
  await choose(page, 'settings-server-picker', 'MacBook Pro');
  await expect(page.getByTestId('settings-server-picker')).toContainText('MacBook Pro');
  await goToTab(page, 'Chat');
  await expect(page.getByTestId('chat-workspace-context')).toContainText('Chat on Build server');
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('Retain B while disconnected');
  await openChatLibrary(page);
  await expect(page.getByTestId('chat-filters-button')).toBeVisible();
  await expect(page.getByTestId('chat-library').getByRole('button', { name: /^Open Chat on Build server,/ })).toBeVisible();
  await page.getByTestId('chat-library').getByRole('button', { name: 'Close', exact: true }).click();
  await goToTab(page, 'Terminal');
  await expect(output.locator('.xterm-accessibility-tree')).toContainText('ran: echo owned-by-B');
});

test('V2 settings inspection and auto-approve are independent of chat', async ({ page }) => {
  await goToTab(page, 'Settings');
  await choose(page, 'settings-server-picker', 'Build server');
  await page.getByTestId('settings-category-permissions').click();
  const overlay = page.getByTestId('settings-section-overlay');
  await expect(overlay.getByText('Changes apply to Build server')).toBeVisible();
  await expect(overlay.getByTestId('settings-server-picker')).toHaveCount(0);
  await overlay.getByRole('switch', { name: 'Auto-approve', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('opencode-mobile.workspaces')).connections.map((entry) => entry.preferences.autoApprove))).toEqual([false, true]);
  await overlay.getByRole('button', { name: 'Close', exact: true }).click();
  await goToTab(page, 'Chat');
  await expect(page.getByTestId('chat-workspace-context')).toContainText('Chat on MacBook Pro');
  await page.getByTestId('chat-prompt-input').fill('Keep this draft');
  const approvalButton = page.getByTestId('chat-composer-approvals');
  const approvalSheet = page.getByTestId('chat-composer-approvals-sheet');
  await expect(approvalButton).toHaveAccessibleName('Approvals: Ask before actions');
  await approvalButton.click();
  await approvalSheet.getByRole('radio', { name: /^Auto-approve/ }).click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('opencode-mobile.workspaces')).connections.map((entry) => entry.preferences.autoApprove))).toEqual([true, true]);
  await approvalButton.click();
  await approvalSheet.getByRole('radio', { name: 'Ask before actions' }).click();
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('opencode-mobile.workspaces')).connections.map((entry) => entry.preferences.autoApprove))).toEqual([false, true]);
  await goToTab(page, 'Settings');
  await expect(page.getByTestId('settings-server-picker')).toContainText('Build server');
});


test('V2 replies to colliding approvals only on the Settings server', async ({ page, request }) => {
  const state = async (index) => (await request.get(`${servers[index].serverUrl}/__control/state`)).json();
  await openChat(page, 'MacBook Pro');
  await sendPrompt(page, 'A waits for approval');
  await expect.poll(async () => (await state(0)).pendingPermissions.length).toBe(1);
  await openChat(page, 'Build server');
  await sendPrompt(page, 'B waits for approval');
  await expect.poll(async () => (await state(1)).pendingPermissions.length).toBe(1);
  expect((await state(0)).pendingPermissions[0].id).toBe((await state(1)).pendingPermissions[0].id);
  const automation = ({ name, projectID, id = 'schedule', status = 'active' }) => ({
    id, name, projectID, directory, status, tz: 'UTC', trigger: { type: 'every', every: '1 day' },
    action: { type: 'prompt' }, runCount: 0, time: { created: 1, updated: 1 },
  });
  const automationFixtures = [
    [automation({ name: 'Studio daily', projectID: servers[0].session.projectID })],
    [
      automation({ name: 'Build daily', projectID: servers[1].session.projectID }),
      automation({ name: 'Separate project daily', projectID: 'other-project', id: 'outside' }),
    ],
  ];
  for (const [index, server] of servers.entries()) {
    const response = await request.post(`${server.serverUrl}/__control/background`, { data: { automations: automationFixtures[index] } });
    expect(response.ok()).toBe(true);
  }
  const missionTab = page.getByTestId('mission-tab');
  await expect(missionTab).toHaveAccessibleName('Mission Control');
  await missionTab.click();
  const mission = page.getByTestId('mission-control');
  const status = page.getByTestId('mission-status-overlay');
  const automationTile = mission.getByTestId('mission-automations');
  await expect(automationTile).toHaveAccessibleName('Active automations: 3');
  await expect(mission.getByTestId('mission-usage')).toContainText('Select a server above');
  await automationTile.click();
  const automationSheet = page.getByTestId('mission-automations-sheet');
  await expect(automationSheet.getByText('MacBook Pro', { exact: true })).toBeVisible();
  await expect(automationSheet.getByText('Build server', { exact: true })).toBeVisible();
  await expect(automationSheet.getByTestId('automation-row')).toHaveCount(3);
  await automationSheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(mission.getByTestId('mission-session-row')).toHaveCount(0);
  await mission.getByRole('button', { name: '2 Attention' }).click();
  await expect(status.getByTestId('mission-session-row').filter({ hasText: 'Permission needed' })).toHaveCount(2);
  await status.getByRole('button', { name: 'Close', exact: true }).click();
  await choose(page, 'mission-server-filter', 'Build server');
  await expect(automationTile).toHaveAccessibleName('Active automations: 2');
  const projectStats = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.origin === servers[1].serverUrl && url.pathname === '/api/experimental/session/stats'
      && url.searchParams.get('project') === servers[1].session.projectID;
  });
  await choose(page, 'mission-project-filter', /^demo-project/);
  await projectStats;
  await expect(automationTile).toHaveAccessibleName('Active automations: 1');
  await expect(mission.getByTestId('mission-activity-total')).toBeVisible();
  await mission.getByTestId('mission-activity-chart').scrollIntoViewIfNeeded();
  await expect(mission.getByTestId('mission-activity-chart')).toBeInViewport({ ratio: 1 });
  await expect(mission.getByRole('button', { name: '1 Attention' })).toBeVisible();
  await expect(missionTab).toHaveAccessibleName('Mission Control');
  await mission.getByRole('button', { name: '1 Attention' }).click();
  await expect(status.getByTestId('mission-session-row')).toHaveCount(1);
  await status.getByRole('button', { name: /^Chat on Build server, Needs attention/ }).click();
  await expect(page.getByTestId('chat-workspace-context')).toContainText('Chat on Build server');
  await goToTab(page, 'Settings');
  await choose(page, 'settings-server-picker', 'Build server');
  await page.getByTestId('settings-category-permissions').click();
  const overlay = page.getByTestId('settings-section-overlay');
  await expect(overlay.getByText('Requested by Chat on Build server')).toBeVisible();
  await overlay.getByRole('button', { name: 'Allow once', exact: true }).click();
  await expect.poll(async () => (await state(1)).pendingPermissions.length).toBe(0);
  expect((await state(0)).pendingPermissions).toHaveLength(1);
  await goToTab(page, 'Chat');
  await expect(missionTab).toHaveAccessibleName('Mission Control');
  await expect(page.getByText(/Finished: permission resolved/).first()).toBeVisible();
  await openChat(page, 'MacBook Pro');
  await expect(page.getByText('Approval needed', { exact: true }).last()).toBeVisible();
});


test('V2 terminal picker is one list with server chips and colliding PTY IDs stay separate', async ({ page, request }) => {
  await request.post(`${servers[0].serverUrl}/api/pty`, { data: { location: { directory }, cwd: directory } });
  await goToTab(page, 'Terminal');
  await page.getByTestId('terminal-create-button').click();
  await choose(page, 'terminal-server-picker', 'Build server');
  await choose(page, 'terminal-project-picker', /^demo-project/);
  await page.getByTestId('terminal-create-confirm').click();
  await page.getByTestId('terminal-selector').click();
  const picker = page.getByTestId('terminal-picker');
  await expect(picker.getByTestId('terminal-server-chip')).toHaveText(['MacBook Pro', 'Build server']);
  await page.getByTestId('terminal-picker-sheet').screenshot({ path: test.info().outputPath('terminal-list.png') });
  await expect(picker.getByRole('button', { name: /^Open Terminal,/ })).toHaveCount(2);
  await expect(picker.getByText('MacBook Pro / demo-project', { exact: true })).toHaveCount(0);
  await picker.getByRole('button', { name: /^Open Terminal,.*MacBook Pro/ }).click();
  await expect(page.getByTestId('terminal-selector')).toContainText('MacBook Pro');
  const output = page.getByTestId('terminal-output');
  await output.click();
  const input = page.getByRole('textbox', { name: 'Terminal input', exact: true });
  await input.pressSequentially('echo A-only'); await input.press('Enter');
  const records = async (index) => (await (await request.get(`${servers[index].serverUrl}/__control/terminal`)).json()).data;
  await expect.poll(async () => (await records(0))[0].input.join('')).toContain('echo A-only');
  expect((await records(1))[0].input.join('')).not.toContain('echo A-only');
});

test('V2 single-server mode hides redundant context and restores it when a second server is added', async ({ page, request }) => {
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  await expect(page.getByTestId('new-chat-draft')).toBeVisible();
  await expect(page.getByTestId('new-chat-server-picker')).toContainText('MacBook Pro');
  await expect(page.getByTestId('new-chat-project-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await openChatLibrary(page);
  const library = page.getByTestId('chat-library');
  await expect(library.getByTestId('chat-filters-button')).toBeVisible();
  await library.getByTestId('chat-filters-button').click();
  await page.getByTestId('chat-scope-project').click();
  await expect(page.getByTestId('chat-scope-project-options').getByRole('radio', { name: 'demo-project' })).toBeVisible();
  await page.getByTestId('chat-scope-project-options').getByRole('button', { name: 'Back' }).click();
  await page.getByTestId('conversation-filters').getByRole('button', { name: 'Back' }).click();
  await library.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('mission-tab').click();
  const mission = page.getByTestId('mission-control');
  await expect(mission).toBeVisible();
  await expect(mission.getByTestId('mission-server-filter')).toHaveCount(0);
  await expect(mission.getByTestId('mission-project-filter')).toBeVisible();
  await goToTab(page, 'Terminal');
  await page.getByTestId('terminal-create-button').click();
  await expect(page.getByTestId('terminal-server-picker')).toHaveCount(0);
  await expect(page.getByTestId('terminal-project-picker')).toBeVisible();
  await expect(page.getByTestId('terminal-create-confirm')).toBeEnabled();
  await page.getByTestId('new-terminal-sheet').getByRole('button', { name: 'Cancel', exact: true }).click();
  await goToTab(page, 'Settings');
  await expect(page.getByTestId('settings-server-picker')).toHaveCount(0);
  await expect(page.getByText('Selected server', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('single-server-settings.png') });
  await page.getByTestId('settings-category-advanced').click();
  await expect(page.getByTestId('settings-project-picker')).toHaveCount(0);
  await expect(page.getByTestId('settings-server-picker')).toHaveCount(0);
  await page.getByTestId('settings-section-overlay').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByTestId('settings-category-extensions').click();
  const extensionsOverlay = page.getByTestId('settings-section-overlay');
  await expect(extensionsOverlay.getByTestId('settings-project-picker')).toBeVisible();
  await extensionsOverlay.getByRole('button', { name: 'All projects', exact: true }).click();
  await expect(extensionsOverlay.getByTestId('settings-project-picker')).toHaveCount(0);
  await extensionsOverlay.getByRole('button', { name: 'Close', exact: true }).click();
  await goToTab(page, 'Settings');
  const port = await getFreePort();
  const process = spawnV2Server(port);
  const serverUrl = `http://127.0.0.1:${port}`;
  servers.push({ name: 'Second server', process, serverUrl });
  await waitForServer(request, `${serverUrl}/api/info`);
  await addConnection(page, { name: 'Second server', url: serverUrl });
  await goToTab(page, 'Settings');
  await expect(page.getByTestId('settings-server-picker')).toBeVisible();
  await page.getByTestId('settings-category-advanced').click();
  const advancedOverlay = page.getByTestId('settings-section-overlay');
  await expect(advancedOverlay.getByTestId('settings-project-picker')).toHaveCount(0);
  await expect(advancedOverlay.getByTestId('settings-server-picker')).toHaveCount(0);
  await advancedOverlay.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByTestId('mission-tab').click();
  await expect(page.getByTestId('mission-control').getByTestId('mission-server-filter')).toBeVisible();
  await goToTab(page, 'Chat');
  await openChatLibrary(page);
  await library.getByTestId('chat-filters-button').click();
  await page.getByTestId('chat-scope-server').click();
  await expect(page.getByTestId('chat-scope-server-options').getByRole('radio', { name: 'Second server', exact: true })).toBeVisible();
});

test('V2 keeps server chips visible for long chat titles', async ({ page, request }) => {
  const longTitle = `Long-session-${'x'.repeat(96)}`;
  await request.post(`${servers[0].serverUrl}/api/session`, { data: { title: longTitle, location: { directory } } });
  await openChatLibrary(page);
  const row = page.getByTestId('chat-library').getByRole('button', { name: `Open ${longTitle}, MacBook Pro, ${directory}` });
  const chip = row.getByText(/MacBook Pro ·/);
  const titleText = row.getByText(longTitle, { exact: true });
  await expect(row).toBeVisible();
  await expect(titleText).toBeVisible();
  await expect(chip).toContainText('MacBook Pro');
  await expect(chip).toBeVisible();
  // The drawer slides in. Wait for the row to be stable before comparing
  // separate bounding boxes captured across multiple browser calls.
  await row.click({ trial: true });
  const rowBox = await row.boundingBox();
  const titleBox = await titleText.boundingBox();
  const chipBox = await chip.boundingBox();
  expect(rowBox).not.toBeNull();
  expect(titleBox).not.toBeNull();
  expect(chipBox).not.toBeNull();
  expect(chipBox.x).toBeGreaterThanOrEqual(rowBox.x);
  expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  expect(chipBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
});

test('V2 automatically fails over to a connected server when another connection fails', async ({ page }) => {
  const failed = servers[1];
  await page.route(`${failed.serverUrl}/**`, (route) => route.fulfill({
    status: 503,
    headers: { 'access-control-allow-origin': '*' },
    json: { error: 'Temporarily unavailable' },
  }));
  await goToTab(page, 'Settings');
  await ensureConnectionSection(page);
  await page.getByTestId('connection-row-server-1').click();
  await page.getByTestId('connection-disconnect-server-1').click();
  await expect(page.getByTestId('connection-connect-server-1')).toBeVisible();
  await page.getByTestId('connection-connect-server-1').click();
  await expect(page.getByTestId('connection-row-server-1')).toContainText('Unavailable', { timeout: 15_000 });
  await goToTab(page, 'Chat');
  await expect(page.getByText('Connect to OpenCode Mobile')).toHaveCount(0);
  await expect(page.getByTestId('chat-workspace-context')).toContainText('Chat on MacBook Pro');
  await expect(page.getByPlaceholder('Message OpenCode')).toBeVisible();
});

test('V2 opens a chat on another server without waiting for its session list', async ({ page, request }) => {
  const title = 'Slow switch target';
  await request.post(`${servers[1].serverUrl}/api/session`, { data: { title, location: { directory } } });
  await openChatLibrary(page);
  const row = page.getByTestId('chat-library').getByRole('button', { name: `Open ${title}, Build server, ${directory}` });
  await expect(row).toBeVisible();

  let release;
  let heldRequests = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(`${servers[1].serverUrl}/api/session**`, async (route) => {
    if (route.request().method() === 'GET') {
      heldRequests += 1;
      await gate;
    }
    await route.continue();
  });

  try {
    await row.click();
    await expect(page.getByTestId('chat-library')).not.toBeVisible({ timeout: 10_000 });
    await expect.poll(() => heldRequests).toBeGreaterThan(0);
    await expect(page.getByTestId('transcript-skeleton')).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByTestId('chat-workspace-context')).toContainText(title);
});
