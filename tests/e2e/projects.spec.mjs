import { expect, test } from './helpers/fixtures.mjs';

import { backendOrigin, chatAction, chatWorkspaceContext, connectToServer, expectConnectedTo, getFreePort, goToTab, openChatLibrary, openReadyChat, reconnectActiveConnection, resetScenario, seedOnboarding, sendPrompt, spawnV1Server, spawnV2Server, waitForServer, workspaceProjectButton, workspaceWorktreeButton } from './helpers/flows.mjs';

test.beforeEach(async ({ page }, info) => {
  await seedOnboarding(page, info);
});

async function entryActions(page, path, capture = false) {
  const more = page.getByTestId(`project-entry-more-${path}`);
  await more.evaluate((element) => {
    let parent = element.parentElement;
    while (parent && parent.scrollWidth <= parent.clientWidth) parent = parent.parentElement;
    if (parent) parent.scrollLeft = parent.scrollWidth;
  });
  if (capture) await page.screenshot({ path: test.info().outputPath('file-actions-swipe.png') });
  await more.click();
  await expect(page.getByTestId('project-entry-actions')).toBeVisible();
  if (capture) await page.screenshot({ path: test.info().outputPath('file-actions-sheet.png') });
}

test('file swipe actions rename, copy, cut, paste and confirm replacement', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReadyChat(page); await goToTab(page, 'Projects');
  await page.getByTestId('project-entry-src').click();
  await expect(page.getByTestId('project-entry-rename-src/demo.ts')).toBeEnabled();
  await entryActions(page, 'src/demo.ts', true);
  await page.getByTestId('project-entry-action-copy-path').click();
  await expect(page.getByText('Path copied.', { exact: true })).toBeVisible();
  await entryActions(page, 'src/demo.ts');
  await page.getByTestId('project-entry-action-rename').click();
  await page.getByTestId('project-entry-name').fill('renamed.ts');
  await page.screenshot({ path: test.info().outputPath('file-actions-rename.png') });
  await page.getByTestId('project-entry-save').click();
  await expect(page.getByTestId('project-entry-src/renamed.ts')).toBeVisible();
  await expect(page.getByTestId('project-entry-src/demo.ts')).toHaveCount(0);
  await entryActions(page, 'src/renamed.ts');
  await page.getByTestId('project-entry-action-copy').click();
  await page.getByRole('button', { name: 'demo-project', exact: true }).click();
  await page.getByTestId('project-file-paste').click();
  await expect(page.getByTestId('project-entry-renamed.ts')).toBeVisible();
  await expect(page.getByTestId('project-file-clipboard')).toBeVisible();
  await page.getByTestId('project-file-paste').click();
  await expect(page.getByTestId('project-file-paste')).toBeEnabled();
  await entryActions(page, 'renamed.ts'); await page.getByTestId('project-entry-action-cut').click();
  await entryActions(page, 'assets', true); await page.getByTestId('project-entry-action-paste').click();
  await expect(page.getByTestId('project-file-clipboard')).toHaveCount(0);
  await expect(page.getByTestId('project-entry-renamed.ts')).toHaveCount(0);
  await page.getByTestId('project-entry-assets').click();
  await expect(page.getByTestId('project-entry-assets/renamed.ts')).toBeVisible();
  const content = await request.get(`${backendOrigin()}/api/fs/read/assets/renamed.ts?location[directory]=/workspace/demo-project`);
  expect(await content.text()).toContain('OpenCode 1.18.3');
  await page.getByTestId('project-entry-assets/renamed.ts').click();
  await expect(page.getByText(/export const demo/)).toBeVisible();
});

test('file clipboard survives workspace switches and folder collisions stay blocked', async ({ page }) => {
  await openReadyChat(page); await goToTab(page, 'Projects');
  await expect(page.getByTestId('project-entry-rename-src')).toBeEnabled();
  await entryActions(page, 'src'); await page.getByTestId('project-entry-action-copy').click();
  const project = workspaceProjectButton(page);
  await project.click(); await page.getByTestId('project-add-button').click();
  await page.getByTestId('project-directory-path').fill('/workspace/secondary-project');
  await page.getByTestId('project-directory-add').click();
  await expect(project).toContainText('secondary-project');
  await expect(page.getByTestId('project-file-clipboard')).toContainText('/workspace/demo-project');
  await expect(page.getByTestId('project-file-paste')).toBeEnabled();
  await page.getByTestId('project-file-paste').click();
  await expect(page.getByRole('alert')).toContainText('Folders cannot be replaced');
  await page.getByTestId('project-entry-assets').click();
  await page.getByTestId('project-file-paste').click();
  await expect(page.getByTestId('project-entry-assets/src')).toBeVisible();
  await page.getByTestId('project-entry-assets/src').click();
  await page.getByTestId('project-entry-assets/src/demo.ts').click();
  await expect(page.getByText(/OpenCode 1.18.3/)).toBeVisible();
});

test('v1 compatibility keeps Copy path while file mutations are disabled', async ({ page }) => {
  await openReadyChat(page); await goToTab(page, 'Projects');
  const row = page.getByTestId('project-entry-src');
  const bounds = await row.boundingBox();
  await page.mouse.move(bounds.x + 25, bounds.y + bounds.height / 2); await page.mouse.down();
  await expect(page.getByTestId('project-entry-actions')).toBeVisible(); await page.mouse.up();
  await expect(page.getByTestId('project-entry-action-copy-path')).toBeEnabled();
  await expect(page.getByTestId('project-entry-action-rename')).toBeDisabled();
  await expect(page.getByTestId('project-entry-action-copy')).toBeDisabled();
  await expect(page.getByTestId('project-entry-actions')).toContainText('require OpenCode 2');
});

test('Chat and Project use the same project picker @smoke', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await goToTab(page, 'Projects');
  const projectDropdown = workspaceProjectButton(page);
  await expect(projectDropdown).toContainText('demo-project');
  await expect(page.getByTestId('project-refresh-button')).toBeVisible();
  await projectDropdown.click();
  await expect(page.getByTestId('project-picker')).toBeVisible();
  // The server catalog is the list: unopened server projects are visible
  // without typing their path.
  await expect(page.getByTestId('project-picker').getByRole('button', { name: 'Select secondary-project' })).toBeVisible();
  await page.getByTestId('project-add-button').click();
  await page.getByTestId('project-directory-path').fill('/workspace/secondary-project');
  await page.getByTestId('project-directory-add').click();
  await expect(page.getByText('secondary-project', { exact: true }).first()).toBeVisible();
  await projectDropdown.click();
  await expect(page.getByRole('button', { name: 'Select secondary-project' })).toBeVisible();
  await page.getByRole('button', { name: 'Select secondary-project' }).click();
  await expect(page.getByText('secondary-project', { exact: true }).first()).toBeVisible();

  await goToTab(page, 'Chat');
  await expect(chatWorkspaceContext(page)).toContainText('secondary-project');
  await openChatLibrary(page);
  await page.getByTestId('chat-library').getByRole('button', { name: 'Close' }).click();
  await goToTab(page, 'Projects');
  await expect(projectDropdown).toContainText('secondary-project');

  await projectDropdown.click();
  await page.getByTestId('project-add-button').click();
  await page.getByTestId('project-directory-path').fill('/outside/new-project');
  await page.getByTestId('project-directory-add').click();
  await expect(page.getByText('OpenCode could not open that directory. Check the server path.')).toBeVisible();
  await page.getByTestId('project-directory-path').fill('/workspace/new-project');
  await page.getByTestId('project-directory-add').click();
  await expect(projectDropdown).toContainText('new-project');
  await projectDropdown.click();
  await expect(page.getByRole('button', { name: 'Select new-project' })).toBeVisible();
});

test('project file search opens deterministic file content', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await goToTab(page, 'Projects');
  await page.getByTestId('project-file-search').fill('demo');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('src/demo.ts', { exact: true }).last()).toBeVisible();
  await page.getByText('src/demo.ts', { exact: true }).last().click();
  await expect(page.getByText(/OpenCode 1\.18\.3/)).toBeVisible();
});

test('project files save through a conflict-checked VCS patch', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await goToTab(page, 'Projects');
  await page.getByTestId('project-file-search').fill('demo');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByText('src/demo.ts', { exact: true }).last().click();
  await page.getByText('Edit', { exact: true }).click();
  await page.getByTestId('project-file-editor').fill('export const demo = "OpenCode SDK 1.18.3";\n');
  await page.getByTestId('project-file-save-button').click();
  await expect(page.getByText(/OpenCode SDK 1\.18\.3/)).toBeVisible();
});

test('worktrees are created from New chat and MCP servers can be created', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  const draft = page.getByTestId('new-chat-draft');
  const worktrees = async () => (await (await request.get(`${backendOrigin()}/__control/state`)).json()).worktrees;
  const before = (await worktrees()).length;
  const stageWorktree = async (name) => {
    await draft.getByTestId('new-chat-workspace-picker').click();
    await page.getByTestId('workspace-picker').getByTestId('new-chat-new-worktree').click();
    await page.getByTestId('new-chat-worktree-name').fill(name);
    await page.getByTestId('new-chat-use-worktree').click();
    await expect(draft.getByTestId('new-chat-workspace-picker')).toContainText(name);
  };
  await stageWorktree('cancelled-worktree');
  await page.keyboard.press('Escape');
  expect((await worktrees()).length).toBe(before);
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  await stageWorktree('mobile-test');
  expect((await worktrees()).length).toBe(before);
  await draft.getByTestId('chat-prompt-input').fill('Start the new worktree chat');
  const setup = (url) => url.pathname === '/api/session';
  const failCreate = (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 503, json: { error: 'Test session creation failed' } }) : route.continue();
  await page.route(setup, failCreate);
  await draft.getByTestId('new-chat-send').click();
  await expect(draft.getByTestId('new-chat-status')).toContainText('Worktree created.');
  await expect(draft.getByTestId('chat-prompt-input')).toHaveValue('Start the new worktree chat');
  expect((await worktrees()).length).toBe(before + 1);
  await page.unroute(setup, failCreate);
  await draft.getByTestId('new-chat-send').click();
  await expect(draft).not.toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Finished: Start the new worktree chat/).first()).toBeVisible();
  expect((await worktrees()).length).toBe(before + 1);
  await expect(chatWorkspaceContext(page)).toContainText('mobile-test');
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  await expect(draft.getByTestId('new-chat-project-picker')).toContainText('demo-project');
  await expect(draft.getByTestId('new-chat-workspace-picker')).toContainText('Main');
  await page.keyboard.press('Escape');
  // Chat only reports the workspace. Selection lives on the Projects header.
  await expect(page.getByTestId('chat-workspace-project-button')).toHaveCount(0);
  await expect(page.getByTestId('chat-workspace-worktree-button')).toHaveCount(0);
  await goToTab(page, 'Projects');
  await workspaceWorktreeButton(page).click();
  await expect(page.getByTestId('workspace-picker')).toContainText('mobile-test');
  await page.getByTestId('workspace-picker').getByRole('button', { name: 'Close', exact: true }).click();
  // The fake server exposes project extensions only for the canonical project
  // root, so return to Local before exercising the Extensions surface.
  await workspaceWorktreeButton(page).click();
  await page.getByTestId('workspace-picker').getByRole('radio', { name: /^Main checkout/ }).click();
  await page.getByTestId('workspace-picker').getByRole('button', { name: 'Done', exact: true }).click();
  await expect(workspaceWorktreeButton(page)).toContainText('Main checkout');

  await goToTab(page, 'Settings');
  await page.getByText('Extensions', { exact: true }).click();
  await page.getByTestId('settings-extension-mcp-open').click();
  await page.getByRole('button', { name: 'Connection type. Command on server', exact: true }).click();
  await page.getByRole('option', { name: 'Remote server', exact: true }).click();
  await expect(page.getByTestId('settings-extension-mcp-target')).toHaveAttribute('placeholder', 'https://example.com/mcp');
  await page.getByTestId('settings-extension-mcp-name').fill('web-tools');
  await page.getByTestId('settings-extension-mcp-target').fill('https://example.test/mcp');
  await page.getByTestId('settings-extension-mcp-add').click();
  await expect(page.getByText('web-tools', { exact: true })).toBeVisible({ timeout: 30_000 });
});

test('OpenCode 2 adds a server project from the shared picker @smoke', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  const port = await getFreePort();
  const server = spawnV2Server(port);
  try {
    await waitForServer(request, `http://127.0.0.1:${port}/api/info`);
    await openReadyChat(page);
    await connectToServer(page, `http://127.0.0.1:${port}`);
    await openChatLibrary(page);
    await page.getByTestId('chat-library').getByRole('button', { name: 'Close' }).click();
    await goToTab(page, 'Projects');
    await workspaceProjectButton(page).click();
    await page.getByTestId('project-add-button').click();
    await page.getByTestId('project-directory-path').fill('/workspace/v2-new-project');
    await page.getByTestId('project-directory-add').click();
    await goToTab(page, 'Chat');
    await expect(chatWorkspaceContext(page)).toContainText('v2-new-project');
    const serverProjects = await (await request.get(`http://127.0.0.1:${port}/api/project`)).json();
    expect(serverProjects.some((project) => project.canonical === '/workspace/v2-new-project')).toBe(true);
    const [promptResponse] = await Promise.all([
      page.waitForResponse((response) => response.url().startsWith(`http://127.0.0.1:${port}/api/session/`) && response.url().endsWith('/prompt') && response.request().method() === 'POST'),
      sendPrompt(page, 'Retained project chat'),
    ]);
    expect(promptResponse.status()).toBe(200);
    const { data: { sessionID: retainedSessionId } } = await promptResponse.json();
    const { data: promptedSession } = await (await request.get(`http://127.0.0.1:${port}/api/session/${retainedSessionId}`)).json();
    expect(promptedSession.location.directory).toBe('/workspace/v2-new-project');
    await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('');
    await expect(page.getByText(/Finished: Retained project chat/).first()).toBeVisible({ timeout: 30_000 });
    await goToTab(page, 'Projects');
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/api/project') && response.request().method() === 'GET'),
      page.getByTestId('project-refresh-button').click(),
    ]);
    await expect(workspaceProjectButton(page)).toContainText('v2-new-project');
    await goToTab(page, 'Chat');
    await openChatLibrary(page);
    await chatAction(page, 'Retained project chat', 'Favorite');
    await page.getByTestId('chat-library').getByRole('button', { name: /^Open Retained project chat,/ }).click();
    await expect(page.getByTestId('chat-library')).not.toBeVisible();
    await expect(page.getByText(/Finished: Retained project chat/).first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => globalThis.localStorage.getItem('opencode-mobile.favorite-sessions'))).toContain(retainedSessionId);
    await goToTab(page, 'Projects');
    await expect(workspaceProjectButton(page)).toContainText('v2-new-project');
    await workspaceProjectButton(page).click();
    await expect(page.getByRole('button', { name: 'Select v2-new-project' })).toBeVisible();
    await page.getByTestId('project-picker').getByRole('button', { name: 'Close', exact: true }).click();
    await goToTab(page, 'Settings');
    await reconnectActiveConnection(page);
    await expectConnectedTo(page, String(port));
    await page.reload();
    await goToTab(page, 'Projects');
    // Cold start derives the project from the server (default location
    // first), not from local memory.
    await expect(workspaceProjectButton(page)).toContainText('demo-project');
    await workspaceProjectButton(page).click();
    await expect(page.getByRole('button', { name: 'Select v2-new-project' })).toBeVisible();
    await page.getByRole('button', { name: 'Select v2-new-project' }).click();
    await expect(workspaceProjectButton(page)).toContainText('v2-new-project');
    await workspaceProjectButton(page).click();
    await page.getByTestId('project-picker').getByRole('button', { name: 'Close', exact: true }).click();
    await goToTab(page, 'Chat');
    await openChatLibrary(page);
    await page.getByTestId('chat-library').getByRole('button', { name: /^Open Retained project chat,/ }).click();
    await expect(page.getByTestId('chat-library')).not.toBeVisible();
    await expect(page.getByText(/Finished: Retained project chat/).first()).toBeVisible();
  } finally {
    server.kill('SIGTERM');
  }
});

test('OpenCode 2 lists every project chat across session pages', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  const port = await getFreePort();
  const server = spawnV2Server(port);
  const origin = `http://127.0.0.1:${port}`;
  const projectPath = '/workspace/demo-project';
  try {
    await waitForServer(request, `${origin}/api/info`);
    // A page smaller than the project's chat count: only a client that follows
    // the session-list cursor can show every chat.
    expect((await request.post(`${origin}/__control/session-page`, { data: { size: 2 } })).ok()).toBeTruthy();
    for (const title of ['First page chat', 'Second page chat', 'Third page chat']) {
      const created = await request.post(`${origin}/api/session`, { data: { title, location: { directory: projectPath } } });
      expect(created.ok()).toBeTruthy();
    }
    await openReadyChat(page);
    await connectToServer(page, origin);
    await openChatLibrary(page);
    for (const title of ['First page chat', 'Second page chat', 'Third page chat']) {
      await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    }
  } finally {
    server.kill('SIGTERM');
  }
});

for (const contract of ['v1', 'v2']) {
  test(`${contract} project browses scoped folders and switches worktrees across tabs`, async ({ page, request }) => {
    const port = await getFreePort();
    const server = contract === 'v1' ? spawnV1Server(port) : spawnV2Server(port);
    try {
      await resetScenario(request, 'happy-path');
      await waitForServer(request, `http://127.0.0.1:${port}/${contract === 'v1' ? 'path' : 'api/info'}`);
      await openReadyChat(page);
      await connectToServer(page, `http://127.0.0.1:${port}`);
      await page.setViewportSize({ width: 390, height: 844 });
      await goToTab(page, 'Projects');
      await expect(page.getByTestId('project-entry-src')).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Worktrees' })).toHaveCount(0);
      await expect(workspaceProjectButton(page)).toContainText('demo-project');
      await expect(workspaceWorktreeButton(page)).toHaveCount(0);
      await page.screenshot({ path: `/tmp/opencode-project-${contract}.png` });
      await page.getByTestId('project-entry-src').click();
      await expect(page.getByTestId('project-entry-src/demo.ts')).toBeVisible();
      await goToTab(page, 'Chat');
      await goToTab(page, 'Projects');
      await expect(page.getByTestId('project-entry-src/demo.ts')).toBeVisible();
      await page.getByTestId('project-file-search').fill('README');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByTestId('project-entry-README.md').click();
      await expect(page.getByText(/# Demo project/)).toBeVisible();
      await page.getByLabel('Close file').click();
      await expect(page.getByText('Results for “README”')).toBeVisible();
      await page.getByRole('button', { name: 'Clear search' }).click();
      await expect(page.getByTestId('project-entry-src/demo.ts')).toBeVisible();
      await page.getByRole('button', { name: 'demo-project', exact: true }).click();
      await page.getByTestId('project-entry-assets').click();
      if (contract === 'v2') {
        await page.getByTestId('project-entry-assets/pixel.png').click();
        await expect(page.getByTestId('project-file-image-preview')).toBeVisible();
        const imageDownload = page.waitForEvent('download');
        await page.getByTestId('project-file-download').click();
        expect((await imageDownload).suggestedFilename()).toBe('pixel.png');
        await page.getByLabel('Close file').click();
        await page.getByTestId('project-entry-assets/archive.zip').click();
        await expect(page.getByTestId('project-file-document-preview')).toBeVisible();
        const archiveDownload = page.waitForEvent('download');
        await page.getByTestId('project-file-download').click();
        expect((await archiveDownload).suggestedFilename()).toBe('archive.zip');
        await page.getByLabel('Close file').click();
      } else {
        await page.getByTestId('project-entry-assets/binary.dat').click();
        await expect(page.getByTestId('project-file-binary-unavailable')).toBeVisible();
        await page.getByLabel('Close file').click();
      }
      await workspaceProjectButton(page).click();
      const picker = page.getByTestId('project-picker');
      // The server catalog is the list: unopened server projects are visible
      // without typing their path.
      await expect(picker.getByRole('button', { name: 'Select secondary-project' })).toBeVisible();
      await picker.getByTestId('project-add-button').click();
      // The add form starts on the server folder browser.
      await expect(picker.getByTestId('project-directory-picker')).toBeVisible();
      if (contract === 'v2') {
        // V2 starts at the server filesystem root.
        await expect(picker.getByTestId('project-directory-path')).toHaveValue('/');
        await expect(picker.getByTestId('project-directory-entry-workspace')).toBeVisible();
        await picker.getByTestId('project-directory-entry-workspace').click();
        await expect(picker.getByTestId('project-directory-path')).toHaveValue('/workspace');
        await picker.getByTestId('project-directory-entry-demo-project').click();
        await expect(picker.getByTestId('project-directory-path')).toHaveValue('/workspace/demo-project');
      }
      await expect(picker.getByTestId('project-directory-entry-src')).toBeVisible();
      await picker.getByTestId('project-directory-entry-src').click();
      await expect(picker.getByTestId('project-directory-path')).toHaveValue('/workspace/demo-project/src');
      await picker.getByTestId('project-directory-up').click();
      await expect(picker.getByTestId('project-directory-path')).toHaveValue('/workspace/demo-project');
      if (contract === 'v2') {
        // Absolute browsing must not register visited folders as projects.
        await picker.getByTestId('project-directory-up').click();
        await expect(picker.getByTestId('project-directory-path')).toHaveValue('/workspace');
        await expect(picker.getByTestId('project-directory-entry-browse-only')).toBeVisible();
        await picker.getByTestId('project-directory-entry-browse-only').click();
        await expect(picker.getByTestId('project-directory-path')).toHaveValue('/workspace/browse-only');
        const projects = await (await request.get(`http://127.0.0.1:${port}/api/project`)).json();
        expect(projects.some((project) => project.canonical === '/workspace/browse-only')).toBe(false);
      }
      await picker.getByTestId('project-directory-path').fill('/workspace/secondary-project');
      await picker.getByTestId('project-directory-add').click();
      await page.getByTestId('project-entry-src').click();
      await page.getByTestId('project-entry-src/demo.ts').click();
      await expect(page.getByText(/export const workspace = "\/workspace\/secondary-project"/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(1);
      await page.getByLabel('Close file').click();
      await expect(page.getByTestId('project-worktree-add')).toHaveCount(0);

      // Worktree creation lives in New chat, not in the Projects picker.
      await goToTab(page, 'Chat');
      await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
      await page.getByTestId('new-chat-workspace-picker').click();
      await page.getByTestId('workspace-picker').getByTestId('new-chat-new-worktree').click();
      await page.getByTestId('new-chat-worktree-name').fill('scoped-task');
      await page.getByTestId('new-chat-use-worktree').click();
      const newDraft = page.getByTestId('new-chat-draft');
      await newDraft.getByTestId('chat-prompt-input').fill('Start the scoped chat');
      await newDraft.getByTestId('new-chat-send').click();
      await expect(newDraft).not.toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/Finished: Start the scoped chat/).first()).toBeVisible({ timeout: 20_000 });
      await expect(chatWorkspaceContext(page)).toContainText('secondary-project');
      await expect(chatWorkspaceContext(page)).toContainText('scoped-task');
      await expect(page.getByTestId('chat-workspace-project-button')).toHaveCount(0);
      await expect(page.getByTestId('chat-workspace-worktree-button')).toHaveCount(0);

      await goToTab(page, 'Projects');
      await workspaceProjectButton(page).click();
      await expect(page.getByRole('button', { name: 'Select scoped-task' })).toHaveCount(0);
      await page.getByTestId('project-picker').getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByTestId('project-entry-README.md').click();
      await expect(page.getByText('# Worktree scoped-task', { exact: false })).toBeVisible();
      await page.getByLabel('Close file').click();
      await goToTab(page, 'Chat');
      await sendPrompt(page, 'Work in the selected worktree');
      await expect(page.getByText(/Finished: Work in the selected worktree/).first()).toBeVisible({ timeout: 20_000 });
      await goToTab(page, 'Terminal');
      await page.getByTestId('terminal-create-button').click();
      await page.getByTestId('terminal-create-confirm').click();
      await expect(page.getByTestId('terminal-output')).toBeVisible();
      await goToTab(page, 'Projects');
      await page.reload();
      // Cold start opens the project picker and derives the project from the
      // server (default location first), not from local memory: demo-project
      // is back.
      await page.getByTestId('project-option-active').click();
      await expect(workspaceProjectButton(page)).toContainText('demo-project');
      await workspaceProjectButton(page).click();
      await expect(picker.getByRole('button', { name: 'Select secondary-project' })).toBeVisible();
      await picker.getByRole('button', { name: 'Select secondary-project' }).click();
      await expect(workspaceProjectButton(page)).toContainText('secondary-project');
      await expect(workspaceWorktreeButton(page)).toContainText('Main checkout');

      // The active worktree is protected in management. Switch to Local first.
      await workspaceWorktreeButton(page).click();
      await expect(page.getByTestId('workspace-picker')).toBeVisible();
      await page.getByTestId('workspace-picker').getByRole('radio', { name: /^Main checkout/ }).click();
      await page.getByTestId('workspace-picker').getByRole('button', { name: 'Done', exact: true }).click();
      await expect(page.getByTestId('workspace-picker')).not.toBeVisible();
      await expect(workspaceWorktreeButton(page)).toContainText('Main checkout');
      await workspaceWorktreeButton(page).click();
      await page.getByTestId('workspace-picker').getByRole('button', { name: 'Manage worktrees' }).click();
      await page.getByRole('button', { name: 'Remove scoped-task' }).click();
      await expect(page.getByTestId('workspace-picker')).not.toBeVisible();
      await expect(workspaceWorktreeButton(page)).toHaveCount(0);

      // The picker renders the server catalog; there is no local close
      // action because there is no local entry to remove.
      await workspaceProjectButton(page).click();
      await expect(picker.getByRole('button', { name: 'Select secondary-project' })).toBeVisible();
      await expect(picker.getByTestId('project-remove-/workspace/secondary-project')).toHaveCount(0);

      if (contract === 'v2') {
        // Server-archived projects stay hidden until the toggle is enabled.
        await expect(picker.getByRole('button', { name: 'Select archived-project' })).toHaveCount(0);
        await picker.getByTestId('project-show-archived').click();
        await expect(picker.getByText('Archived on OpenCode')).toBeVisible();
        await expect(picker.getByTestId('project-restore-project-archived')).toBeVisible();
        await picker.getByTestId('project-restore-project-archived').click();
        await expect(picker.getByTestId('project-restore-project-archived')).toHaveCount(0);
        // Restoring rejoins the flat server list directly.
        await expect(picker.getByRole('button', { name: 'Select archived-project' })).toBeVisible();
      }

      // Device-local archive markers hide and restore a server project without
      // changing the server catalog. Reopening proves the archive switch is off
      // by default, and the local and server archived rows share that switch.
      await picker.getByRole('button', { name: 'Close', exact: true }).click();
      await workspaceProjectButton(page).click();
      await picker.getByTestId('project-archive-/workspace/demo-project').click();
      await expect(picker.getByRole('button', { name: 'Select demo-project' })).toHaveCount(0);
      await expect(picker.getByTestId('project-restore-hidden-/workspace/demo-project')).toHaveCount(0);
      await picker.getByTestId('project-show-archived').click();
      await expect(picker.getByTestId('project-restore-hidden-/workspace/demo-project')).toBeVisible();
      await picker.getByTestId('project-restore-hidden-/workspace/demo-project').click();
      await expect(picker.getByRole('button', { name: 'Select demo-project' })).toBeVisible();
      await expect(picker.getByTestId('project-restore-hidden-/workspace/demo-project')).toHaveCount(0);

      // Re-adding the same path is also an explicit restore.
      await picker.getByTestId('project-archive-/workspace/demo-project').click();
      await expect(picker.getByTestId('project-restore-hidden-/workspace/demo-project')).toBeVisible();
      await picker.getByTestId('project-add-button').click();
      await picker.getByTestId('project-directory-path').fill('/workspace/demo-project');
      await picker.getByTestId('project-directory-add').click();
      await expect(picker).not.toBeVisible({ timeout: 20_000 });
      await workspaceProjectButton(page).click();
      await expect(picker.getByRole('button', { name: 'Select demo-project' })).toBeVisible();
      await picker.getByTestId('project-show-archived').click();
      await expect(picker.getByTestId('project-restore-hidden-/workspace/demo-project')).toHaveCount(0);
    } finally { server.kill('SIGTERM'); }
  });
}

test('project editor discards edits on close and keeps conflict failures recoverable', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await goToTab(page, 'Projects');
  await page.getByTestId('project-entry-src').click();
  await page.getByTestId('project-entry-src/demo.ts').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByTestId('project-file-editor').fill('unsaved draft');
  await page.getByLabel('Close file').click();
  await expect(page.getByTestId('project-entry-src/demo.ts')).toBeVisible();
  await page.getByTestId('project-entry-src/demo.ts').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByTestId('project-file-editor').fill('unsaved draft');
  await page.route('**/api/fs/read/**', (route) => route.fulfill({ contentType: 'text/plain', body: 'changed on server' }));
  await page.getByTestId('project-file-save-button').click();
  await expect(page.getByText('The file changed on the server. Reopen it before saving.')).toBeVisible();
  await expect(page.getByTestId('project-file-editor')).toHaveValue('unsaved draft');
  await page.getByLabel('Close file').click();
  await expect(page.getByTestId('project-entry-src/demo.ts')).toBeVisible();
});

test('v2 file saves reject conflicts and retain drafts on write failure', async ({ page, request }) => {
  await resetScenario(request, 'happy-path'); await openReadyChat(page);
  await goToTab(page, 'Projects');
  await page.getByTestId('project-file-search').fill('demo');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByText('src/demo.ts', { exact: true }).last().click();
  await page.getByText('Edit', { exact: true }).click();
  const draft = 'export const demo = "V2 😀";\n';
  await page.getByTestId('project-file-editor').fill(draft);
  let writes = 0;
  await page.route('**/api/experimental/fs/write?*', async (route) => {
    writes++; await route.fulfill({ status: 503, json: { error: 'Write offline' } });
  });
  await page.getByTestId('project-file-save-button').click();
  await expect(page.getByText(/Write offline/)).toBeVisible();
  await expect(page.getByTestId('project-file-editor')).toHaveValue(draft);
  expect(writes).toBe(1);
  await page.unroute('**/api/experimental/fs/write?*');
  await page.route('**/api/fs/read/**', (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'External edit' }));
  await page.getByTestId('project-file-save-button').click();
  await expect(page.getByText(/changed on the server/)).toBeVisible();
  await expect(page.getByTestId('project-file-editor')).toHaveValue(draft);
  expect(writes).toBe(1);
  await page.unroute('**/api/fs/read/**');
  await page.getByTestId('project-file-save-button').click();
  await expect(page.getByTestId('project-file-editor')).not.toBeVisible();
  const result = await request.get(`${backendOrigin()}/api/fs/read/src/demo.ts?location[directory]=/workspace/demo-project`);
  expect(await result.text()).toBe(draft);
});
