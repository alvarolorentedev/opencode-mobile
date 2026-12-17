import { addConnection, backendOrigin, chatAction, chatWorkspaceContext, connectToSavedConnection, connectToServer, ensureAiSection, expectComposerModel, expectConnectedTo, fakeV2Origin, getFreePort, goToTab, openChatLibrary, openComposerModel, openReadyChat, resetScenario, seedOnboarding, sendPrompt, spawnV1Server, waitForServer, workspaceProjectButton } from './helpers/flows.mjs';
import { setTimeout as sleep } from 'node:timers/promises';

import { expect, test } from './helpers/fixtures.mjs';


test.beforeEach(async ({ page }, info) => {
  await seedOnboarding(page, info);
});

test('sessions can be renamed and deleted', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await sendPrompt(page, 'Create a session to rename');
  await expect(page.getByText(/Finished:/).first()).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('chat-session-sheet-button').click();
  await expect(page.getByTestId('chat-session-import')).toBeVisible();
  await expect(page.getByTestId('chat-session-export')).toBeVisible();
  await page.getByTestId('chat-session-sheet').getByRole('button', { name: 'Close', exact: true }).click();
  await openChatLibrary(page);
  await expect(page.getByTestId('chat-library').getByRole('button', { name: 'New chat', exact: true })).toBeVisible();
  await expect(page.getByTestId('chat-library').getByTestId('chat-library-import')).toHaveCount(0);
  await chatAction(page, 'Create a session to rename', 'Rename');
  await page.getByTestId('chat-library-title-input').fill('Renamed from Playwright');
  await page.getByText('Save', { exact: true }).click();
  await expect(page.getByText('Renamed from Playwright', { exact: true }).first()).toBeVisible();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await openChatLibrary(page);
  await chatAction(page, 'Renamed from Playwright', 'Delete');
  await expect(page.getByText('Renamed from Playwright', { exact: true }).nth(1)).not.toBeVisible();
});

test('sessions can be archived and restored from the on-demand archived view', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await sendPrompt(page, 'Create a session to archive');
  await expect(page.getByText(/Finished:/).first()).toBeVisible({ timeout: 20_000 });
  await openChatLibrary(page);

  await chatAction(page, 'Create a session to archive', 'Archive');
  await expect(page.getByRole('button', { name: /^Open Create a session to,/ })).toHaveCount(0);

  await page.getByTestId('chat-filters-button').click();
  await page.getByTestId('chat-show-archived').click();
  await page.getByTestId('chat-scope-server').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('conversation-filters')).toBeVisible();
  await page.getByTestId('chat-apply-filters').click();
  await expect(page.getByRole('button', { name: /^Open Create a session to,/ })).toBeVisible();
  await chatAction(page, 'Create a session to archive', 'Restore');

  await page.getByTestId('chat-filters-button').click();
  await page.getByTestId('chat-show-archived').click();
  await page.getByTestId('chat-apply-filters').click();
  await expect(page.getByRole('button', { name: /^Open Create a session to,/ })).toBeVisible();
});

test('favorites open sessions in the current project', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await sendPrompt(page, 'Favorite current project session');
  await expect(page.getByText(/Finished:/).first()).toBeVisible({ timeout: 20_000 });

  await openChatLibrary(page);
  await chatAction(page, 'Favorite current project session', 'Favorite');
  await expect(page.getByTestId('chat-library').getByTestId(/^chat-library-favorite-/).first()).toBeVisible();
  await page.getByTestId('chat-library').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('chat-library')).not.toBeVisible();
  await page.getByTestId('chat-prompt-input').fill('Existing conversation draft');
  const sessionCount = async () => (await (await request.get(`${backendOrigin()}/api/session`)).json()).data.length;
  const before = await sessionCount();
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  const draft = page.getByTestId('new-chat-draft');
  await expect(draft).toBeVisible();
  await expect(draft.getByTestId('chat-prompt-input')).toHaveValue('');
  await draft.getByTestId('chat-prompt-input').fill('Discard this new draft');
  await openChatLibrary(page);
  await page.getByTestId('chat-library').getByRole('button', { name: /^Open Favorite current project session/ }).first().click();
  await expect(draft).not.toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message OpenCode' })).toHaveValue('Existing conversation draft');
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  await expect(draft.getByTestId('chat-prompt-input')).toHaveValue('Discard this new draft');
  await page.keyboard.press('Escape');
  await page.getByTestId('new-chat-discard-confirm').click();
  await expect(draft).not.toBeVisible();
  await expect(page.getByTestId('chat-prompt-input')).toHaveValue('Existing conversation draft');
  expect(await sessionCount()).toBe(before);
  await openChatLibrary(page);
  await page.getByTestId('chat-library').getByRole('button', { name: 'Open Favorite current project session' }).first().click();

  await expect(
    page.locator('text=/Finished: Favorite current project session/ >> visible=true').first(),
  ).toBeVisible({ timeout: 20_000 });
});

test('favorites switch projects and open cross-project sessions @smoke', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  const fakeServer = backendOrigin();
  const projectPath = '/workspace/secondary-project';

  const createResponse = await request.post(`${fakeServer}/api/session`, {
    data: { title: 'Favorite Cross Project Session', location: { directory: projectPath } },
  });
  expect(createResponse.ok()).toBeTruthy();
  const { id: sessionId } = (await createResponse.json()).data;

  await request.post(`${fakeServer}/api/session/${sessionId}/prompt`, {
    data: { text: 'Open me through a favorite' },
  });
  await expect.poll(async () => {
    const response = await request.get(`${fakeServer}/api/session/${sessionId}/message`);
    return (await response.json()).data.some((entry) => (entry.content ?? []).some((part) => part.type === 'text' && part.text.startsWith('Finished: Open me through a favorite')));
  }, { timeout: 20_000 }).toBe(true);
  await openReadyChat(page);

  await page.goto(`/session/${sessionId}?project=${encodeURIComponent(projectPath)}`, {
    waitUntil: 'domcontentloaded',
  });
  await expect(
    page.locator('text=/Finished: Open me through a favorite/ >> visible=true').first(),
  ).toBeVisible({ timeout: 20_000 });

  await openChatLibrary(page);
  await chatAction(page, 'Favorite Cross Project Session', 'Favorite');
  await expect(page.getByTestId('chat-library').getByTestId(/^chat-library-favorite-/).first()).toBeVisible();

  await page.getByTestId('chat-library').getByRole('button', { name: 'Close' }).click();
  await goToTab(page, 'Projects');
  await workspaceProjectButton(page).click();
  await page.getByTestId('project-picker').getByRole('button', { name: 'Select demo-project' }).click();
  await goToTab(page, 'Chat');
  await openChatLibrary(page);
  await expect(chatWorkspaceContext(page).first()).toContainText('demo-project');
  await page.getByTestId('chat-library').getByRole('button', { name: /^Open Favorite Cross Project Session,/ }).click();
  await expect(page.getByTestId('chat-library')).not.toBeVisible();

  await expect(
    page.locator('text=/Finished: Open me through a favorite/ >> visible=true').first(),
  ).toBeVisible({ timeout: 20_000 });
});

test('favorites drop sessions deleted on the server', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await sendPrompt(page, 'Favorite vanishing session');
  await expect(page.getByText(/Finished:/).first()).toBeVisible({ timeout: 20_000 });

  await openChatLibrary(page);
  await chatAction(page, 'Favorite vanishing session', 'Favorite');
  await expect(page.getByTestId('chat-library').getByTestId(/^chat-library-favorite-/).first()).toBeVisible();

  const deleteResponse = await request.delete(`${backendOrigin()}/api/session/session-1`);
  expect(deleteResponse.ok()).toBeTruthy();

  // A complete active catalog proves the chat is gone, so its favorite
  // fallback is hidden instead of offering a session that cannot open.
  await expect(
    page.getByTestId('chat-library').getByRole('button', { name: 'Open Favorite vanishing session' }),
  ).toHaveCount(0);
});

test('rapid favorite taps across projects settle on the last target', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  const fakeServer = backendOrigin();
  const projectPath = '/workspace/secondary-project';

  const createResponse = await request.post(`${fakeServer}/api/session`, {
    data: { title: 'Rapid Tap Secondary', location: { directory: projectPath } },
  });
  expect(createResponse.ok()).toBeTruthy();
  const { id: secondarySessionId } = (await createResponse.json()).data;

  await request.post(`${fakeServer}/api/session/${secondarySessionId}/prompt`, {
    data: { text: 'Secondary rapid tap target' },
  });
  await sleep(1500);
  await openReadyChat(page);
  await sendPrompt(page, 'Primary rapid tap target');
  await expect(page.getByText(/Finished: Primary rapid tap target/).first()).toBeVisible({ timeout: 20_000 });

  await page.goto(`/session/${secondarySessionId}?project=${encodeURIComponent(projectPath)}`, {
    waitUntil: 'domcontentloaded',
  });
  await expect(
    page.locator('text=/Finished: Secondary rapid tap target/ >> visible=true').first(),
  ).toBeVisible({ timeout: 20_000 });
  await openChatLibrary(page);
  await chatAction(page, 'Rapid Tap Secondary', 'Favorite');

  await page.getByTestId('chat-library').getByRole('button', { name: 'Close' }).click();
  await goToTab(page, 'Projects');
  await workspaceProjectButton(page).click();
  await page.getByTestId('project-picker').getByRole('button', { name: 'Select demo-project' }).click();
  await goToTab(page, 'Chat');
  await openChatLibrary(page);
  await chatAction(page, 'Primary rapid tap target', 'Favorite');
  await expect(page.getByTestId('chat-library').getByTestId(/^chat-library-favorite-/).first()).toBeVisible();

  // Dispatch both presses back to back so the second lands before the first
  // navigation closes the library.
  await page.getByTestId('chat-library').getByRole('button', { name: /^Open (Rapid Tap Secondary|Primary rapid tap target)/ }).evaluateAll((nodes) => {
    const secondary = nodes.find((node) => node.getAttribute('aria-label').startsWith('Open Rapid Tap Secondary'));
    const primary = nodes.find((node) => node.getAttribute('aria-label').startsWith('Open Primary rapid tap target'));
    if (!secondary || !primary) throw new Error('Both captured chat targets must be present.');
    secondary.click(); primary.click();
  });

  await expect(
    page.locator('text=/Finished: Primary rapid tap target/ >> visible=true').first(),
  ).toBeVisible({ timeout: 20_000 });
});

test('chat library lists recently used sessions from other projects and switches on tap', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  const fakeServer = backendOrigin();
  const projectPath = '/workspace/secondary-project';

  const createResponse = await request.post(`${fakeServer}/api/session`, {
    data: { title: 'Recent Secondary Session', location: { directory: projectPath } },
  });
  expect(createResponse.ok()).toBeTruthy();
  const { id: sessionId } = (await createResponse.json()).data;
  await request.post(`${fakeServer}/api/session/${sessionId}/prompt`, {
    data: { text: 'Recent secondary work' },
  });
  await sleep(1200);

  await openReadyChat(page);
  await openChatLibrary(page);

  await expect(page.getByText('Running & recent', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('chat-library').getByText('Recent Secondary Session', { exact: true })).toBeVisible();
  await expect(page.getByTestId('chat-library').getByText('secondary-project', { exact: false }).first()).toBeVisible();
  await expect(page.getByTestId('chat-library').getByRole('button', { name: /Unread/ })).toHaveCount(1);

  await page.getByTestId('chat-library').getByRole('button', { name: 'Open Recent Secondary Session' }).first().click();

  await expect(page.locator('text=/Finished: Recent secondary work/ >> visible=true').first()).toBeVisible({ timeout: 20_000 });
  // The canonical VCS query may already have supplied the branch in the header.
  await expect(chatWorkspaceContext(page)).toContainText('secondary-project', { timeout: 20_000 });

  // The group is connection-wide, so it is still listed after switching to the
  // project that owns the session (and the session is not duplicated below).
  await openChatLibrary(page);
  await expect(page.getByText('Running & recent', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('chat-library').getByRole('button', { name: 'Open Recent Secondary Session' })).toHaveCount(1);
  await expect(page.getByTestId('chat-library').getByRole('button', { name: /Unread/ })).toHaveCount(0);
});

test('chat library navigation does not wait for the session list', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  const fakeServer = backendOrigin();
  const projectPath = '/workspace/secondary-project';

  const createResponse = await request.post(`${fakeServer}/api/session`, {
    data: { title: 'List independent target', location: { directory: projectPath } },
  });
  expect(createResponse.ok()).toBeTruthy();
  const { id: sessionId } = (await createResponse.json()).data;
  await request.post(`${fakeServer}/api/session/${sessionId}/prompt`, {
    data: { text: 'List independent work' },
  });
  await sleep(1200);

  await openReadyChat(page);
  await openChatLibrary(page);
  const row = page.getByTestId('chat-library').getByRole('button', { name: 'Open List independent target' }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });

  // Hold every session read. In-app navigation must not await one: the sheet
  // closes from provider state even though the target runtime's list is stalled.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(`${fakeServer}/api/session**`, async (route) => {
    if (route.request().method() === 'GET') await gate;
    await route.continue();
  });
  try {
    await row.click();
    await expect(page.getByTestId('chat-library')).not.toBeVisible({ timeout: 10_000 });
  } finally {
    release();
  }
  await expect(page.locator('text=/Finished: List independent work/ >> visible=true').first()).toBeVisible({ timeout: 20_000 });
});

test('chat library lists running sessions from other projects', async ({ page, request }) => {
  await resetScenario(request, 'permission');
  const fakeServer = backendOrigin();
  const projectPath = '/workspace/secondary-project';

  const createResponse = await request.post(`${fakeServer}/api/session`, {
    data: { title: 'Running Secondary Session', location: { directory: projectPath } },
  });
  expect(createResponse.ok()).toBeTruthy();
  const { id: sessionId } = (await createResponse.json()).data;
  await request.post(`${fakeServer}/api/session/${sessionId}/prompt`, {
    data: { text: 'Running secondary work' },
  });
  await sleep(500);

  await openReadyChat(page);
  await openChatLibrary(page);

  await expect(page.getByText('Running & recent', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('chat-library').getByText(/secondary-project · Running/)).toBeVisible();
  await expect(page.getByTestId('chat-library').getByText('Running Secondary Session', { exact: true })).toBeVisible();
  await expect(page.getByTestId('chat-library').getByText('secondary-project', { exact: false }).first()).toBeVisible();
});

test('saved connections keep sessions, caches, and routing settings separate', async ({ page, request }) => {
  // Two servers, two prompts, and two profile switches need more headroom than
  // a single-flow test.
  test.setTimeout(90_000);
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  // Connection A is the default happy-path server. Give it a session, then
  // save it as a named connection and give it a non-default routing setting.
  const serverA = fakeV2Origin();
  await connectToServer(page, serverA);
  await sendPrompt(page, 'Server A session');
  await expect(page.getByText(/Finished: Server A session/).first()).toBeVisible({ timeout: 20_000 });

  await goToTab(page, 'Settings');
  await addConnection(page, { name: 'Server A', url: serverA });
  await expectConnectedTo(page, new URL(serverA).port);

  await ensureAiSection(page);
  await page.getByTestId('settings-add-provider-button').click();
  await page.getByRole('radio', { name: 'OpenRouter', exact: true }).or(page.getByRole('button', { name: 'OpenRouter', exact: true })).click();
  await page.getByPlaceholder('Paste your API key').fill('sk-test-openrouter');
  await page.getByTestId('settings-provider-save-button').click();
  await expect(page.getByText('Configure OpenRouter')).not.toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'OpenRouter 1 of 1 selected' })).toBeVisible();
  await goToTab(page, 'Chat');
  await openComposerModel(page);
  await page.getByTestId('chat-model-picker').getByRole('button', { name: /^Auto / }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('chat-model-picker')).toHaveCount(0);
  await expectComposerModel(page, 'Auto · OpenRouter');

  // Connection B is a separate process with separate server state but the same
  // project paths, which is the cache-isolation case.
  const port = await getFreePort();
  const serverB = spawnV1Server(port);
  try {
    await waitForServer(request, `http://127.0.0.1:${port}/path`);
    await goToTab(page, 'Settings');
    await addConnection(page, { name: 'Server B', url: `http://127.0.0.1:${port}` });
    await expectConnectedTo(page, String(port));

    await goToTab(page, 'Chat');
    await expectComposerModel(page, 'GPT-4.1 mini');
    await sendPrompt(page, 'Server B session');
    await expect(page.getByText(/Finished: Server B session/).first()).toBeVisible({ timeout: 20_000 });

    // Switching to A restores its routing setting and session list.
    await goToTab(page, 'Settings');
    await connectToSavedConnection(page, 'Server A');
    await expectConnectedTo(page, new URL(serverA).port);
    await goToTab(page, 'Chat');
    await expectComposerModel(page, 'Auto · OpenRouter');
    await openChatLibrary(page);
    await expect(page.getByTestId('chat-library').getByRole('button', { name: 'Open Server A session' }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('chat-library').getByRole('button', { name: 'Open Server B session' })).toBeVisible();
    await page.getByTestId('chat-library').getByRole('button', { name: 'Close' }).click();

    // Switching back to B restores B's server default model and its sessions.
    await goToTab(page, 'Settings');
    await connectToSavedConnection(page, 'Server B');
    await expectConnectedTo(page, String(port));
    await goToTab(page, 'Chat');
    await expectComposerModel(page, 'GPT-4.1 mini');
    await openChatLibrary(page);
    await expect(page.getByTestId('chat-library').getByRole('button', { name: 'Open Server B session' }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('chat-library').getByRole('button', { name: 'Open Server A session' })).toBeVisible();
  } finally {
    serverB.kill('SIGTERM');
  }
});
