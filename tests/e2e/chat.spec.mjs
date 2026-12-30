import { attachFile, backendOrigin, chooseDiffSource, closeComposerSettings, connectToServer, ensureConnectionSection, expectComposerModel, getFreePort, goToTab, openChatLibrary, openComposerModel, openFilesChanged, openReadyChat, resetScenario, seedOnboarding, sendPrompt, spawnV1Server, spawnV2Server, swipeSheetHeaderDown, waitForServer, workspaceProjectButton } from './helpers/flows.mjs';
import { Buffer } from 'node:buffer';
import { expect, test } from './helpers/fixtures.mjs';


test.beforeEach(async ({ page }, info) => {
  await seedOnboarding(page, info);
});

test('attachment tiles preview images, text and documents above the related message', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await page.setViewportSize({ width: 390, height: 844 });
  await openReadyChat(page);
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  await attachFile(page, 'pixel.png', 'image/png', image);
  const tile = page.getByTestId('attachment-tile');
  await expect(tile).toHaveCount(1);
  expect((await tile.boundingBox()).width).toBe(56);
  await expect(tile).not.toContainText('pixel.png');
  await expect(tile.getByTestId('attachment-expand')).toBeVisible();
  await tile.click();
  await expect(page.getByTestId('attachment-preview')).toBeVisible();
  await expect(page.getByTestId('attachment-image-preview')).toBeVisible();
  const preview = await page.getByTestId('attachment-image-preview').boundingBox();
  expect(preview?.width).toBeGreaterThan(300);
  expect(preview?.height).toBeGreaterThan(600);
  const imageDownload = page.waitForEvent('download');
  await page.getByTestId('attachment-save').click();
  expect((await imageDownload).suggestedFilename()).toBe('pixel.png');
  await page.getByTestId('attachment-preview').getByRole('button', { name: 'Close', exact: true }).first().click();
  const wave = Buffer.alloc(44 + 16000);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24); wave.writeUInt32LE(16000, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(16000, 40);
  await attachFile(page, 'sound.wav', 'audio/wav', wave);
  await tile.nth(1).click();
  const play = page.getByTestId('attachment-audio-play');
  await expect(play).toBeEnabled();
  await play.click();
  await expect(play).toContainText('Pause');
  await page.getByTestId('attachment-preview').getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.getByTestId('attachment-remove').nth(1).click();
  await attachFile(page, 'preview.pdf', 'application/pdf', Buffer.from('%PDF-1.4\npreview'));
  await tile.nth(1).click();
  const download = page.waitForEvent('download');
  await page.getByTestId('attachment-open-external').click();
  expect((await download).suggestedFilename()).toBe('preview.pdf');
  await page.getByTestId('attachment-preview').getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.getByTestId('attachment-remove').nth(1).click();
  await sendPrompt(page, 'Explain the attached pixel');
  const message = page.locator('[data-testid^="transcript-message-"]').filter({ has: page.getByText('Explain the attached pixel', { exact: true }) });
  await expect(message.getByTestId('attachment-tile')).toBeVisible();
  // Compare document order rather than viewport coordinates. The transcript
  // auto-scrolls while the message settles, so two boundingBox() reads can be
  // taken at different scroll positions and report a false vertical inversion.
  await expect.poll(async () => message.evaluate((node) => {
    const tile = node.querySelector('[data-testid="attachment-tile"]');
    const text = [...node.querySelectorAll('*')].find((element) => element.textContent === 'Explain the attached pixel');
    return Boolean(tile && text && tile.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  await page.reload();
  await expect(message.getByTestId('attachment-tile')).toBeVisible({ timeout: 20_000 });
  await message.getByTestId('attachment-tile').click();
  await expect(page.getByTestId('attachment-image-preview')).toBeVisible();
});

test('reverting a running reply stops it before staging the rewind', async ({ page, request }) => {
  await resetScenario(request, 'inbox');
  await page.setViewportSize({ width: 390, height: 844 });
  await openReadyChat(page);
  // The attachment strip sits above the composer card inside the shared composer container.
  const composer = page.getByTestId('chat-composer-card').locator('xpath=..');
  await attachFile(page, 'revert-notes.txt', 'text/plain', Buffer.from('Keep this attachment'));
  await expect(composer.getByTestId('attachment-tile')).toHaveCount(1);
  const admission = page.waitForResponse((response) => response.url().endsWith('/prompt') && response.request().method() === 'POST');
  await sendPrompt(page, 'Keep working on the revert');
  const sessionID = (await (await admission).json()).data.sessionID;
  await expect(page.getByTestId('transcript-activity-session-status')).toContainText('OpenCode is working…');
  await expect(page.getByText('Working on: Keep working on the revert', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  const userMessage = page.locator('[data-testid^="transcript-message-"]').filter({ has: page.getByText('Keep working on the revert', { exact: true }) });
  await userMessage.getByTestId(/^message-actions-/).click();
  await page.getByRole('button', { name: 'Revert from this message' }).click();

  await expect(page.getByTestId('chat-revert-notice')).toBeVisible();
  await expect(userMessage).toHaveCount(0);
  await expect(page.getByText('Working on: Keep working on the revert', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('transcript-activity-session-status')).toHaveCount(0);
  await expect(page.getByText('Action failed', { exact: true })).toHaveCount(0);
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('Keep working on the revert');
  await expect(composer.getByTestId('attachment-tile')).toHaveCount(1);
  await composer.getByTestId('attachment-tile').click();
  await expect(page.getByTestId('attachment-text-preview')).toHaveText('Keep this attachment');
  await page.getByTestId('attachment-preview').getByRole('button', { name: 'Close', exact: true }).first().click();

  await page.getByTestId('chat-revert-cancel').click();
  await expect(page.getByTestId('chat-revert-notice')).toHaveCount(0);
  await expect(userMessage).toBeVisible();
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('');

  // Staging from another client and reopening the session must keep the same
  // boundary: hidden transcript, notice, and no composer prefilling.
  const messageID = (await userMessage.getAttribute('data-testid')).replace('transcript-message-', '');
  const staged = await request.post(`${backendOrigin()}/api/session/${sessionID}/revert/stage`, { data: { messageID } });
  expect(staged.ok()).toBeTruthy();
  await expect(page.getByTestId('chat-revert-notice')).toBeVisible();
  await expect(userMessage).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId('chat-revert-notice')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Keep working on the revert', { exact: true })).toHaveCount(0);
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('');
  await page.getByTestId('chat-revert-cancel').click();
  await expect(page.getByTestId('chat-revert-notice')).toHaveCount(0);
  await expect(page.getByText('Keep working on the revert', { exact: true }).first()).toBeVisible();
});

test('OpenCode 2 keeps steer and append prompts pinned until delivery and recovers them after reload', async ({ page, request }) => {
  test.setTimeout(90_000);
  await resetScenario(request, 'happy-path');
  const port = await getFreePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = spawnV2Server(port, 'inbox');
  try {
    await waitForServer(request, `${origin}/api/info`);
    await page.setViewportSize({ width: 390, height: 844 });
    await openReadyChat(page);
    await connectToServer(page, origin);
    const admission = page.waitForResponse((response) => response.url().endsWith('/prompt') && response.request().method() === 'POST');
    await sendPrompt(page, 'Keep working on the first task');
    const sessionID = (await (await admission).json()).data.sessionID;
    await expect(page.getByText('Working on: Keep working on the first task', { exact: true })).toBeVisible({ timeout: 20_000 });
    await sendPrompt(page, 'Steer at the next step');
    const pending = page.getByTestId('pending-prompts');
    await expect(pending).toContainText('Waiting to be used… · Steer');
    await expect(pending.getByTestId('pending-prompt')).toHaveCount(1);
    expect((await pending.boundingBox()).y).toBeLessThan((await page.getByPlaceholder('Message OpenCode').boundingBox()).y);
    await goToTab(page, 'Settings');
    await page.getByTestId('settings-category-responses').click();
    await page.getByRole('button', { name: /Messages sent while working/ }).click();
    await page.getByText('Append', { exact: true }).click();
    await goToTab(page, 'Chat');
    await attachFile(page, 'notes.txt', 'text/plain', Buffer.from('Preview café notes'));
    await page.getByTestId('attachment-tile').click();
    await expect(page.getByTestId('attachment-text-preview')).toHaveText('Preview café notes');
    await page.getByTestId('attachment-preview').getByRole('button', { name: 'Close', exact: true }).first().click();
    await sendPrompt(page, 'Append these notes');
    await sendPrompt(page, 'Append the final task');
    await expect(pending.getByTestId('pending-prompt')).toHaveCount(3);
    await expect(pending).not.toContainText('Sending…');
    await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('');
    await expect(pending).toContainText('Waiting to be used… · Append');
    await page.reload();
    await expect(pending.getByTestId('pending-prompt')).toHaveCount(3, { timeout: 20_000 });
    expect(sessionID).toBeTruthy();
    await request.post(`${origin}/__control/inbox`, { data: { sessionID, action: 'step' } });
    await expect(pending.getByTestId('pending-prompt')).toHaveCount(2);
    await expect(page.getByText('Steer at the next step', { exact: true })).toHaveCount(1);
    await request.post(`${origin}/__control/event-stream`, { data: { suppress: true, disconnect: true } });
    await request.post(`${origin}/__control/inbox`, { data: { sessionID, action: 'complete' } });
    await expect(pending.getByTestId('pending-prompt')).toHaveCount(1, { timeout: 20_000 });
    const message = page.locator('[data-testid^="transcript-message-"]').filter({ has: page.getByText('Append these notes', { exact: true }) });
    await expect(message.getByTestId('attachment-tile')).toBeVisible();
    await message.getByTestId('attachment-tile').click();
    await expect(page.getByTestId('attachment-text-preview')).toHaveText('Preview café notes');
    await page.getByTestId('attachment-preview').getByRole('button', { name: 'Close', exact: true }).first().click();
    await request.post(`${origin}/__control/inbox`, { data: { sessionID, action: 'complete' } });
    await expect(pending).not.toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Append the final task', { exact: true })).toHaveCount(1);
    await page.route('**/api/session/*/prompt', (route) => route.fulfill({ status: 500, json: { error: 'Rejected prompt' } }));
    await sendPrompt(page, 'Retry my failed message');
    await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue('Retry my failed message');
    await expect(pending).not.toBeVisible();
  } finally {
    server.kill();
  }
});

test('happy path keeps the main chat flow stable @smoke', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await sendPrompt(page, 'Stabilize the chat flow against the fake server');

  await expect(page.getByText(/Finished:/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Flow stayed stable against the fake OpenCode server/).first()).toBeVisible();
  const assistantMessage = page.locator('[data-testid^="transcript-message-"]').filter({ hasText: 'Flow stayed stable against the fake OpenCode server' });
  await expect(assistantMessage.getByText('GPT-4.1 mini', { exact: true })).toBeVisible();
  await page.getByTestId('chat-session-sheet-button').click();
  const filesChanged = page.getByTestId('chat-session-files-changed');
  await expect(filesChanged).toHaveAccessibleName('Review changes. 1 file changed, +6 / -1');
  await expect(filesChanged.getByText('1', { exact: true })).toBeVisible();
  await filesChanged.click();
  await expect(page.getByTestId('changes-overlay')).toBeVisible();
  await page.getByText('app/(tabs)/index.tsx', { exact: true }).click();
  await expect(page.getByText(/export default function ChatLandingScreen/)).toBeVisible();
  await goToTab(page, 'Projects');
  await expect(page.getByTestId('more-tab')).toHaveAccessibleName('More');
  // The inactive tab stays mounted, so it must stay out of the accessibility
  // tree. expo-router 58.0.32 marks it inert on web instead of aria-hidden and
  // Playwright's role engine does not honour inert.
  await expect(page.locator('[aria-label^="Open chats"]').first().locator('xpath=ancestor-or-self::*[@inert or @aria-hidden="true"]')).toHaveCount(1);
  await page.getByTestId('project-view-changes').click();
  await expect(page.getByText('Modified', { exact: true })).toHaveCount(2);
});

test('tab navigation preserves the mounted app and an unsent chat draft @smoke', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  const documentRequests = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documentRequests.push(request.url());
    }
  });
  const draft = 'Keep this draft while switching tabs';
  await page.getByPlaceholder('Message OpenCode').click();
  await page.getByPlaceholder('Message OpenCode').fill(draft);
  await expect(page.getByTestId('chat-primary-button')).toHaveAccessibleName('Send task');

  await goToTab(page, 'Settings');
  await ensureConnectionSection(page);
  await goToTab(page, 'Projects');
  await expect(workspaceProjectButton(page)).toBeVisible();
  await goToTab(page, 'Chat');
  await expect(page.getByPlaceholder('Message OpenCode')).toHaveValue(draft);
  expect(documentRequests).toEqual([]);

  await page.getByTestId('chat-primary-button').click();
  await expect(page.getByText(`Finished: ${draft}`, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
});

test('returning to the chat tab keeps the loaded transcript without a skeleton', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await sendPrompt(page, 'Keep this transcript across tabs');
  const finished = page.getByText(/Finished: Keep this transcript across tabs/).first();
  await expect(finished).toBeVisible({ timeout: 20_000 });

  await goToTab(page, 'Projects');
  await expect(workspaceProjectButton(page)).toBeVisible();
  await goToTab(page, 'Chat');

  await expect(finished).toBeVisible();
  await expect(page.getByTestId('transcript-skeleton')).toHaveCount(0);
});

test('chat renders GFM tables, ordered lists, and tappable links', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await sendPrompt(page, 'Render markdown regression fixture');

  const table = page.getByRole('table');
  await expect(table).toBeVisible({ timeout: 20_000 });
  await expect(table.getByRole('columnheader', { name: 'Tool' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Status' })).toHaveCSS('text-align', 'center');
  await expect(table.locator('tbody tr').nth(1).locator('td').nth(2)).toHaveCSS('text-align', 'right');
  await expect.poll(() => table.evaluate((element) => {
    const viewport = element.parentElement;
    return viewport ? getComputedStyle(viewport).overflowX : '';
  })).toBe('auto');
  await expect.poll(() => table.evaluate((element) => {
    const viewport = element.parentElement;
    return Boolean(viewport && viewport.scrollWidth > viewport.clientWidth);
  })).toBe(true);
  const tableViewport = table.locator('xpath=..');
  await tableViewport.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  await expect.poll(() => tableViewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);

  const orderedList = page.locator('ol');
  await expect(orderedList).toBeVisible();
  await expect(orderedList.locator('li')).toHaveCount(2);
  const link = page.getByRole('link', { name: 'Markdown reference' });
  await expect(link).toHaveAttribute('href', 'https://example.com/markdown-reference');
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
  const inlineCode = page.locator('code').filter({ hasText: '<text>' });
  await expect(inlineCode).toHaveCount(1);
  await expect(inlineCode).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.08)');
});

test('files changed menu preserves the composer and remains available for an empty scope', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('tab', { name: 'Session', exact: true })).toHaveCount(0);
  await sendPrompt(page, 'Review changes without losing my draft');
  await expect(page.getByText(/Finished:/).first()).toBeVisible({ timeout: 20_000 });
  const input = page.getByPlaceholder('Message OpenCode');
  await input.fill('Keep this draft while reviewing');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('chat-session-sheet-button').click();
  const filesChanged = page.getByTestId('chat-session-files-changed');
  await expect(filesChanged).toHaveAccessibleName('Review changes. 1 file changed, +6 / -1');
  await expect(filesChanged.getByText('1', { exact: true })).toBeVisible();
  const rowBounds = await filesChanged.boundingBox();
  expect(rowBounds.x).toBeGreaterThanOrEqual(0);
  expect(rowBounds.x + rowBounds.width).toBeLessThanOrEqual(390);
  await page.getByTestId('chat-session-sheet').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByTestId('chat-progress-button')).toBeVisible();
  const progressBounds = await page.getByTestId('chat-progress-button').boundingBox();
  const inputBounds = await input.boundingBox();
  expect(progressBounds.y + progressBounds.height).toBeLessThanOrEqual(inputBounds.y);
  await page.getByTestId('chat-progress-button').click();
  await expect(page.getByTestId('progress-overlay')).toBeVisible();
  await page.getByTestId('progress-overlay').getByRole('button', { name: 'Close', exact: true }).click();
  await openFilesChanged(page);
  const overlay = page.getByTestId('changes-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay.getByText('1 file changed', { exact: true })).toBeVisible();
  const sheet = page.getByTestId('changes-overlay-sheet');
  const sheetBounds = await sheet.boundingBox();
  expect(sheetBounds.width).toBe(390);
  expect(sheetBounds.y).toBeLessThan(100);
  const fileRow = overlay.getByRole('button', { name: /app\/\(tabs\)\/index.tsx/ });
  expect((await fileRow.boundingBox()).height).toBeLessThanOrEqual(56);
  await expect(fileRow).toHaveAttribute('aria-expanded', 'false');
  await expect(overlay.getByText('app/(tabs)/index.tsx', { exact: true })).toBeVisible();
  await overlay.getByText('app/(tabs)/index.tsx', { exact: true }).click();
  await expect(overlay.getByText('export default function ChatLandingScreen() {', { exact: false })).toBeVisible();
  await expect(fileRow).toHaveAttribute('aria-expanded', 'true');
  expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBeTruthy();
  await overlay.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(input).toHaveValue('Keep this draft while reviewing');
  await openFilesChanged(page);
  await chooseDiffSource(page, 'Uncommitted');
  await expect(overlay.getByText('No uncommitted changes.', { exact: true })).toBeVisible();
  await overlay.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByTestId('chat-session-sheet-button').click();
  await expect(page.getByTestId('chat-session-files-changed')).toHaveAccessibleName('Review changes. No file changes yet.');
  await page.getByTestId('chat-session-sheet').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByTestId('chat-progress-button')).toBeVisible();
  await expect(input).toHaveValue('Keep this draft while reviewing');
  expect(errors).toEqual([]);
});

test('conversation drawer closes with Back', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await openChatLibrary(page);
  const library = page.getByTestId('chat-library');
  await expect(library).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
});

test('modal bottom sheets dismiss on a downward header swipe', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await openComposerModel(page);
  const picker = page.getByTestId('chat-model-picker');
  await expect(picker).toBeVisible();
  await swipeSheetHeaderDown(page, picker);
  await expect(picker).toBeHidden();
  await expect(page.getByTestId('chat-prompt-input')).toBeVisible();
});

test('composer exposes agent selection without losing drafts', async ({ page, request }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await resetScenario(request, 'reasoning-variants');
  await openReadyChat(page);
  const prompt = page.getByTestId('chat-prompt-input');
  await expect(page.getByTestId('chat-conversation-mode')).toHaveAccessibleName('Start conversation mode');
  await expect(page.getByTestId('chat-secondary-button')).toHaveAccessibleName('Start dictation');
  const [promptBox, attachBox, dictationBox] = await Promise.all([
    prompt.boundingBox(),
    page.getByTestId('chat-attach-button').boundingBox(),
    page.getByTestId('chat-secondary-button').boundingBox(),
  ]);
  const centerY = (box) => box.y + box.height / 2;
  for (const box of [attachBox, dictationBox]) {
    expect(Math.abs(centerY(box) - centerY(promptBox))).toBeLessThanOrEqual(2);
  }
  await expect(page.getByTestId('chat-composer-approvals')).toBeHidden();
  await prompt.fill('Keep this draft');
  await expect(page.getByTestId('chat-composer-approvals')).toBeVisible();
  await expect(page.getByTestId('chat-primary-button')).toHaveAccessibleName('Send task');
  expect((await page.getByTestId('chat-primary-glyph-container').boundingBox()).width).toBe(36);
  const modelTrigger = page.getByTestId('chat-composer-model');
  const modelBox = await modelTrigger.boundingBox();
  const labelBox = await modelTrigger.getByText(/\S/).last().boundingBox();
  expect(Math.abs(modelBox.x + modelBox.width - (labelBox.x + labelBox.width))).toBeLessThanOrEqual(8);
  await openComposerModel(page);
  const picker = page.getByTestId('chat-model-picker');
  await expect(picker.getByRole('slider', { name: 'Reasoning', exact: true })).toHaveCount(0);
  await expect(picker.getByText('Selected', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(page.getByTestId('chat-composer-model')).toContainText('GPT-4.1 mini');
  await openComposerModel(page);
  await picker.getByTestId('chat-model-picker-search').fill('deepseek');
  await picker.getByRole('button', { name: /DeepSeek V4\.1 Flash Free/ }).click();
  await expect(picker.getByRole('slider', { name: 'Reasoning', exact: true })).toBeVisible();
  const modelSwitch = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname.endsWith('/model'));
  await page.keyboard.press('Escape');
  await modelSwitch;
  const agent = page.getByTestId('chat-composer-agent');
  await agent.click();
  const agentPicker = page.getByTestId('chat-agent-picker');
  await expect(agentPicker.getByRole('radio', { name: 'Build', exact: true })).toBeChecked();
  await agentPicker.getByRole('radio', { name: 'Plan', exact: true }).click();
  await expect(agent).toHaveAccessibleName(/Plan/);
  await agent.click();
  await agentPicker.getByRole('radio', { name: 'Build', exact: true }).click();
  await agent.click();
  await agentPicker.getByRole('radio', { name: 'Plan', exact: true }).click();
  await closeComposerSettings(page);
  await expect(prompt).toHaveValue('Keep this draft');
  const selected = page.waitForRequest((request) => request.url().includes('/agent') && request.method() === 'POST' && request.postDataJSON()?.agent === 'plan');
  await page.getByTestId('chat-primary-button').click();
  await selected;
  await expect(prompt).toHaveValue('');
  await goToTab(page, 'Projects');
  await goToTab(page, 'Chat');
  await expect(page.getByTestId('chat-model-picker')).toHaveCount(0);
});

test('new sessions use server defaults without an app model override', async ({ page, request }) => {
  await resetScenario(request, 'reasoning-variants');
  await openReadyChat(page);
  const modelSwitches = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/model')) modelSwitches.push(request);
  });
  const promptRequest = page.waitForRequest((request) => request.method() === 'POST'
    && new URL(request.url()).pathname.endsWith('/prompt'));
  await sendPrompt(page, 'Use the configured server default');
  const prompt = await promptRequest;
  expect(prompt.postDataJSON()).not.toHaveProperty('model');
  await expect(page.getByText(/Finished: Use the configured server default/).first()).toBeVisible({ timeout: 20_000 });
  expect(modelSwitches).toHaveLength(0);
});

test('model and variant choices persist on the session', async ({ page, request }) => {
  await resetScenario(request, 'reasoning-variants');
  await openReadyChat(page);

  await expectComposerModel(page, 'GPT-4.1 mini · OpenAI');
  await openComposerModel(page);
  const picker = page.getByTestId('chat-model-picker');
  await expect(picker.getByRole('slider', { name: 'Reasoning', exact: true })).toHaveCount(0);
  await picker.getByTestId('chat-model-picker-search').fill('deepseek');
  const modelSwitches = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/model')) modelSwitches.push(request);
  });
  await picker.getByRole('button', { name: /DeepSeek V4\.1 Flash Free/ }).click();
  // The sheet stages the model and its reasoning level, then commits once on dismissal.
  const variant = page.getByRole('slider', { name: 'Reasoning', exact: true });
  await expect(variant).toHaveAttribute('aria-valuemax', '3');
  await expect(variant).toHaveAttribute('aria-valuetext', 'Default');
  await variant.focus();
  await variant.press('ArrowRight');
  await expect(variant).toHaveAttribute('aria-valuetext', 'Low');
  await variant.press('ArrowRight');
  await variant.press('ArrowRight');
  await expect(variant).toHaveAttribute('aria-valuetext', 'Max');
  expect(modelSwitches).toHaveLength(0);
  const selectedModelSwitch = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname.endsWith('/model'));
  await page.keyboard.press('Escape');
  const selectedModelResponse = await selectedModelSwitch;
  expect(selectedModelResponse.request().postDataJSON()).toEqual({ model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'max' } });
  await expect(picker).toHaveCount(0);
  await expectComposerModel(page, 'DeepSeek V4.1 Flash Free · OpenCode · Max');

  const switchCountBeforePrompt = modelSwitches.length;
  await sendPrompt(page, 'Use the maximum reasoning variant');
  await expect(page.getByText(/Finished: Use the maximum reasoning variant/).first()).toBeVisible({ timeout: 20_000 });
  expect(modelSwitches).toHaveLength(switchCountBeforePrompt);
  const stateResponse = await request.get(`${backendOrigin()}/__control/state`);
  expect(stateResponse.ok()).toBeTruthy();
  const state = await stateResponse.json();
  const selectedSessionId = state.sessions[0].id;
  expect(state.sessions[0].model).toEqual({ id: 'deepseek-v4.1-flash-free', providerID: 'opencode', variant: 'max' });
  const maxReply = page.locator('[data-testid^="transcript-message-"]').filter({ hasText: 'Finished: Use the maximum reasoning variant.' });
  await expect(maxReply.getByText('DeepSeek V4.1 Flash Free · Max', { exact: true })).toBeVisible();

  const otherProject = '/workspace/secondary-project';
  const otherSessionResponse = await request.post(`${backendOrigin()}/api/session`, {
    data: { title: 'Other project model choice', location: { directory: otherProject } },
  });
  expect(otherSessionResponse.ok()).toBeTruthy();
  const otherSession = (await otherSessionResponse.json()).data;
  const otherModelResponse = await request.post(`${backendOrigin()}/api/session/${otherSession.id}/model`, {
    data: { model: { id: 'gpt-4.1-mini', providerID: 'openai' } },
  });
  expect(otherModelResponse.ok()).toBeTruthy();

  await page.goto(`/session/${otherSession.id}?project=${encodeURIComponent(otherProject)}`, { waitUntil: 'domcontentloaded' });
  await expectComposerModel(page, 'gpt-4.1-mini · openai');
  await page.goto(`/session/${selectedSessionId}?project=${encodeURIComponent('/workspace/demo-project')}`, { waitUntil: 'domcontentloaded' });
  await expectComposerModel(page, 'DeepSeek V4.1 Flash Free · OpenCode · Max');

  await page.reload();
  await expect(page.getByTestId('chat-prompt-input')).toBeVisible();
  await expectComposerModel(page, 'DeepSeek V4.1 Flash Free · OpenCode · Max');

  await openComposerModel(page);
  const resetVariant = page.getByRole('slider', { name: 'Reasoning', exact: true });
  await resetVariant.focus();
  await resetVariant.press('Home');
  await expect(resetVariant).toHaveAttribute('aria-valuetext', 'Default');
  const defaultSwitch = page.waitForResponse((response) => response.request().method() === 'POST'
    && new URL(response.url()).pathname.endsWith('/model'));
  await page.keyboard.press('Escape');
  const defaultResponse = await defaultSwitch;
  await closeComposerSettings(page);
  expect(defaultResponse.request().postDataJSON()).toEqual({ model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' } });
  const switchCountBeforeDefaultPrompt = modelSwitches.length;
  await sendPrompt(page, 'Use the default reasoning variant');
  await expect(page.getByText(/Finished: Use the default reasoning variant/).first()).toBeVisible({ timeout: 20_000 });
  expect(modelSwitches).toHaveLength(switchCountBeforeDefaultPrompt);
  const finalState = await (await request.get(`${backendOrigin()}/__control/state`)).json();
  expect(finalState.sessions.find((session) => session.id === selectedSessionId).model).toEqual({ id: 'deepseek-v4.1-flash-free', providerID: 'opencode' });
});

test('starter examples fill without sending and library empty copy follows visible chats', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await page.getByText('Explain this project', { exact: true }).click();
  await expect(page.getByTestId('chat-prompt-input')).toHaveValue('Explain this project');
  await expect(page.getByText('Start a new task')).toBeVisible();
  await page.getByText('Help investigate a bug', { exact: true }).click();
  await expect(page.getByTestId('chat-prompt-input')).toHaveValue(/Symptoms:/);
  await openChatLibrary(page);
  const library = page.getByTestId('chat-library');
  await expect(library.getByRole('button', { name: /^Open / }).first()).toBeVisible();
  await expect(library.getByText('No chats found.', { exact: true })).toHaveCount(0);
  await page.getByTestId('chat-library-search').click();
  await page.getByTestId('chat-library-search').fill('not-a-chat-zz');
  await expect(library.getByText('No chats match your search.', { exact: true })).toBeVisible();
});

test('completed progress stays compact and activity patches keep their turn after a later response', async ({ page, request }) => {
  const port = await getFreePort();
  const server = spawnV1Server(port);
  try {
    await waitForServer(request, `http://127.0.0.1:${port}/path`);
    await request.post(`http://127.0.0.1:${port}/session`, { data: { title: 'Review turns' } });
    await page.addInitScript((serverUrl) => { globalThis.localStorage.setItem('opencode-mobile.settings', JSON.stringify({ serverUrl, username: '', directory: '/workspace/demo-project' })); }, `http://127.0.0.1:${port}`);
    await openReadyChat(page);
    await expect(page.getByRole('button', { name: 'Open chats. Review turns' })).toBeVisible();
    await sendPrompt(page, 'Review first turn');
    await expect(page.getByText(/Finished: Review first turn/).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('All tasks completed', { exact: true })).toHaveCount(0);
    const progressFab = page.getByTestId('chat-progress-button');
    await expect(progressFab).toHaveAccessibleName('Open progress. 2 of 2 tasks completed');
    const progressBounds = await progressFab.boundingBox();
    expect(progressBounds.width).toBeLessThanOrEqual(56);
    expect(progressBounds.height).toBeLessThanOrEqual(56);
    // Present deterministic provider-owned todo snapshots through the existing endpoint.
    let completed = 0;
    await page.route('**/session/*/todo?**', (route) => route.fulfill({ json: [
      { content: 'Validate session transcript', status: completed >= 1 ? 'completed' : 'in_progress', priority: 'high' },
      { content: 'Confirm fake server integration', status: completed >= 2 ? 'completed' : 'pending', priority: 'medium' },
    ] }));
    for (completed of [0, 1, 2]) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(progressFab).toHaveAccessibleName(`Open progress. ${completed} of 2 tasks completed`);
    }
    await page.unroute('**/session/*/todo?**');
    await page.getByRole('button', { name: /^Open progress/ }).click();
    await expect(page.getByTestId('progress-overlay')).toBeVisible();
    await page.getByTestId('progress-overlay').getByRole('button', { name: 'Close', exact: true }).click();
    await sendPrompt(page, 'Review second turn');
    await expect(page.getByText(/Finished: Review second turn/).first()).toBeVisible({ timeout: 20_000 });
    await openFilesChanged(page);
    // The default is the latest turn that recorded a change.
    await expect(page.getByText('src/feature.ts', { exact: true })).toBeVisible();
    // Earlier turns keep their own files behind the source picker.
    await page.getByRole('button', { name: /Change files changed source/ }).click();
    await page.getByTestId('diff-source-overlay').getByRole('button', { name: 'Turn 1' }).click();
    await expect(page.getByTestId('diff-source-overlay')).toHaveCount(0);
    await expect(page.getByText('app/(tabs)/index.tsx', { exact: true })).toBeVisible();
    await expect(page.getByText('src/feature.ts', { exact: true })).toHaveCount(0);
  } finally { server.kill('SIGTERM'); }
});

test('Messages only keeps a live activity row while the server is working', async ({ page, request }) => {
  await resetScenario(request, 'inbox');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    globalThis.localStorage.setItem('opencode-mobile.chat-preferences', JSON.stringify({ timelineDetail: 'messages' }));
  });
  await openReadyChat(page);
  await sendPrompt(page, 'Keep working without activity rows');

  const liveActivity = page.getByTestId('transcript-activity-session-status');
  await expect(liveActivity).toBeVisible({ timeout: 15_000 });
  await expect(liveActivity).toContainText('OpenCode is working…');
  await expect(page.locator('[data-testid^="transcript-activity-"]:not([data-testid="transcript-activity-session-status"])')).toHaveCount(0);

  await page.getByTestId('chat-primary-button').click();
  await expect(liveActivity).toBeHidden({ timeout: 15_000 });
});

test('timeline detail hides activity and restores it from the settings slider', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await page.setViewportSize({ width: 390, height: 844 });
  await openReadyChat(page);
  await sendPrompt(page, 'Review the timeline detail');
  await expect(page.getByText(/Finished: Review the timeline detail/).first()).toBeVisible({ timeout: 20_000 });
  const activity = page.getByTestId(/transcript-activity-/);
  await expect(activity).toHaveCount(1);

  await goToTab(page, 'Settings');
  await page.getByTestId('settings-category-responses').click();
  const slider = page.getByTestId('settings-timeline-detail');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Everything');
  await slider.focus();
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Messages only');
  await expect.poll(async () => JSON.parse(await page.evaluate(() => localStorage.getItem('opencode-mobile.chat-preferences')))).toMatchObject({ timelineDetail: 'messages' });

  await goToTab(page, 'Chat');
  await expect(page.getByText(/Finished: Review the timeline detail/).first()).toBeVisible();
  await expect(activity).toHaveCount(0);

  await goToTab(page, 'Settings');
  await page.getByTestId('settings-category-responses').click();
  await expect(slider).toHaveAttribute('aria-valuetext', 'Messages only');
  await slider.focus();
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Everything');
  await goToTab(page, 'Chat');
  await expect(activity).toHaveCount(1);
});

test('commands execute through the primary chat action', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  await sendPrompt(page, '/review src');
  await expect(page.getByText('Command /review src completed.', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
});

test('New chat filters, inserts and executes destination slash commands', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await openChatLibrary(page);
  await page.getByTestId('chat-library-new-chat').click();
  const draft = page.getByTestId('new-chat-draft');
  await expect(draft).toBeVisible();
  const input = draft.getByTestId('chat-prompt-input');

  await input.fill('/rev');
  await expect(draft.getByTestId('composer-suggestion-command-review')).toContainText('Review code');
  await draft.getByTestId('composer-suggestion-command-review').click();
  await expect(input).toHaveValue('/review ');

  await input.fill('/com');
  await expect(draft.getByTestId('composer-suggestion-command-compact')).toHaveCount(0);

  await input.fill('/rev');
  await draft.getByTestId('composer-suggestion-command-review').click();
  await input.fill('/review src');
  await draft.getByTestId('new-chat-send').click();
  await expect(page.getByText('Command /review src completed.', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
});

test('V2 built-ins compact the session and answer side questions transiently', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);

  const input = page.getByTestId('chat-prompt-input');
  await input.fill('/com');
  await expect(page.getByTestId('composer-suggestion-command-compact')).toContainText('Compact this conversation');
  await input.fill('/bt');
  await expect(page.getByTestId('composer-suggestion-command-btw')).toContainText('Ask a side question');

  await sendPrompt(page, '/compact');
  await expect.poll(async () => {
    const state = await (await request.get(`${backendOrigin()}/__control/state`)).json();
    return Object.values(state.messagesBySession).some((messages) => messages.some((message) => message.type === 'compaction'));
  }).toBe(true);
  await expect(page.getByText('Session compacted', { exact: false })).toBeVisible({ timeout: 15_000 });

  await sendPrompt(page, '/btw what changed?');
  const overlay = page.getByTestId('side-question-overlay');
  await expect(overlay).toBeVisible({ timeout: 15_000 });
  await expect(overlay.getByText('what changed?', { exact: true })).toBeVisible();
  await expect(overlay.getByText('Side answer: what changed?', { exact: true })).toBeVisible();
  await overlay.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(overlay).toBeHidden();

  const state = await (await request.get(`${backendOrigin()}/__control/state`)).json();
  expect(Object.values(state.messagesBySession).flat().some((message) => message.type === 'user' && message.text === '/btw what changed?')).toBe(false);
});

test('quotes stay in the composer and render in the transcript', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  await sendPrompt(page, 'Quote this reply');
  await expect(page.getByText(/Finished:/).first()).toBeVisible({ timeout: 20_000 });

  const reply = page.locator('[data-testid^="transcript-message-"]').filter({ hasText: 'Finished: Quote this reply' });
  await reply.getByTestId(/^message-actions-/).click();
  await page.getByTestId(/^quote-message-/).click();
  await expect(page.getByTestId('composer-quotes')).toContainText('Finished:');
  await page.getByTestId('chat-prompt-input').fill('Explain the quoted reply');
  await page.getByTestId('chat-primary-button').click();
  await expect(page.locator('[data-testid^="message-quotes-"]').last()).toContainText('Finished:', { timeout: 20_000 });
});

test('V2 composer suggestions insert commands, context, and shell commands', async ({ page, request }) => {
  await resetScenario(request, 'happy-path');
  await openReadyChat(page);
  const input = page.getByTestId('chat-prompt-input');
  const primary = page.getByTestId('chat-primary-button');

  await input.fill('/rev');
  await expect(page.getByTestId('composer-suggestion-command-review')).toContainText('Review code');
  await page.getByTestId('composer-suggestion-command-review').click();
  await expect(input).toHaveValue('/review ');

  await input.fill('Review @gen');
  await expect(page.getByTestId('composer-suggestion-agent-general')).toContainText('Delegate a focused task.');
  await expect(page.getByTestId('composer-suggestion-skill-opencode')).toHaveCount(0);
  await page.getByTestId('composer-suggestion-agent-general').click();
  await expect(input).toHaveValue('Review @general ');

  await input.fill('Review @open');
  await expect(page.getByTestId('composer-suggestion-skill-opencode')).toContainText('Use this skill for any question about OpenCode.');
  await page.getByTestId('composer-suggestion-skill-opencode').click();
  await expect(input).toHaveValue('Review @opencode ');

  await input.fill('Review @src/de');
  await expect(page.getByTestId('composer-suggestion-file-src-demo.ts')).toBeVisible();
  await page.getByTestId('composer-suggestion-file-src-demo.ts').click();
  await expect(input).toHaveValue('Review @src/demo.ts ');
  await primary.click();
  await expect(page.getByText(/Finished: Review @src\/demo\.ts.*Context: @src\/demo\.ts/).first()).toBeVisible({ timeout: 20_000 });

  await input.fill('!echo composer-shell');
  await expect(page.getByTestId('chat-shell-banner')).toBeVisible();
  await expect(primary).toHaveAccessibleName('Run shell command');
  await primary.click();
  const activity = page.getByTestId(/transcript-activity-/).filter({ hasText: 'Shell' }).first();
  await expect(activity).toContainText('Shell', { timeout: 20_000 });
  await activity.click();
  const shellRow = page.getByTestId(/transcript-activity-item-/).filter({ hasText: 'echo composer-shell' }).last();
  await expect(shellRow).toBeVisible();
  await shellRow.click();
  await expect(page.getByText(/\$ echo composer-shell/)).toBeVisible();
  await expect(page.getByText(/ran: echo composer-shell/)).toBeVisible();
});
