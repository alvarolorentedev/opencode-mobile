import { expect, test } from './helpers/fixtures.mjs';

import { connectToServer, getFreePort, openChatLibrary, openFilesChanged, openReadyChat, resetScenario, seedOnboarding, sendPrompt, spawnV1Server, spawnV2Server, waitForServer } from './helpers/flows.mjs';

test.beforeEach(async ({ page }, info) => {
  await seedOnboarding(page, info);
});

test('polling fallback still finishes the flow when SSE is unavailable @smoke', async ({ page, request }) => {
  await resetScenario(request, 'stream-disconnect');
  await openReadyChat(page);

  await sendPrompt(page, 'Finish through polling fallback');

  await expect(page.getByText(/Finished: Finish through polling fallback/).first()).toBeVisible({ timeout: 40_000 });
  await openFilesChanged(page);
  await expect(page.getByText('app/(tabs)/index.tsx', { exact: true })).toBeVisible({ timeout: 40_000 });
});

test('busy safety polling recovers completion while SSE remains connected @smoke', async ({ page, request }) => {
  const port = await getFreePort();
  const server = spawnV1Server(port);
  const origin = `http://127.0.0.1:${port}`;
  try {
    await resetScenario(request, 'happy-path');
    await waitForServer(request, `${origin}/path`);
    await openReadyChat(page);
    await connectToServer(page, origin);
    const control = `${origin}/__control/event-stream`;
    await expect.poll(async () => (await (await request.post(control, { data: { suppress: true } })).json()).data.clients).toBeGreaterThan(0);
    await sendPrompt(page, 'Recover a missed completion');
    await expect(page.getByText(/Finished: Recover a missed completion/).first()).toBeVisible({ timeout: 20_000 });
    expect((await (await request.post(control, { data: { suppress: false } })).json()).data.clients).toBeGreaterThan(0);
  } finally {
    server.kill('SIGTERM');
  }
});

// A provider error schedules an automatic retry. The retry status is event-only
// (the running set excludes it), so a session-list refresh must not downgrade it
// to idle or the idle connected session stops polling and the transcript
// freezes. The fake server writes the recovered output with no SSE event, so
// only the preserved busy status and its safety poll can surface it.
test('v2 provider retry survives refresh and the safety poll recovers output', async ({ page, request }) => {
  const port = await getFreePort();
  const server = spawnV2Server(port, 'retry');
  const origin = `http://127.0.0.1:${port}`;
  try {
    await resetScenario(request, 'happy-path');
    await waitForServer(request, `${origin}/api/info`);
    await openReadyChat(page);
    await connectToServer(page, origin);
    await sendPrompt(page, 'Retry recovery');
    await expect(page.getByText('Retry 2', { exact: true })).toBeVisible({ timeout: 15_000 });
    // Recovered output lands after the post-send refresh window and emits no
    // event, so the 10s busy safety poll is the only thing that can render it.
    await expect(page.getByText(/Recovered: Retry recovery/).first()).toBeVisible({ timeout: 30_000 });
  } finally {
    server.kill('SIGTERM');
  }
});

for (const protocol of ['v1', 'v2']) {
  test(`${protocol} SSE reconnect reconciles a missed blocking question`, async ({ page, request }) => {
    const port = await getFreePort();
    const server = protocol === 'v2' ? spawnV2Server(port, 'question') : spawnV1Server(port, 'question');
    const origin = `http://127.0.0.1:${port}`;
    try {
      await resetScenario(request, 'happy-path');
      await waitForServer(request, `${origin}${protocol === 'v2' ? '/api/info' : '/path'}`);
      await openReadyChat(page);
      await connectToServer(page, origin);
      const control = `${origin}/__control/event-stream`;
      await expect.poll(async () => (await (await request.post(control, { data: { suppress: true } })).json()).data.clients).toBeGreaterThan(0);
      // Create a pending interaction outside the selected chat. The idle client
      // has no safety poll, so only reconnect reconciliation can discover it.
      const sessionsPath = protocol === 'v2' ? '/api/session' : '/session';
      const created = await (await request.post(`${origin}${sessionsPath}`, { data: { title: 'Missed question' } })).json();
      const session = protocol === 'v2' ? created.data : created;
      await request.post(`${origin}${sessionsPath}/${session.id}/${protocol === 'v2' ? 'prompt' : 'prompt_async'}`, {
        data: protocol === 'v2' ? { text: 'Ask an implementation question' } : { parts: [{ type: 'text', text: 'Ask an implementation question' }] },
      });
      const pendingPath = protocol === 'v2' ? '/api/form?location[directory]=/workspace/demo-project' : '/question?directory=/workspace/demo-project';
      await expect.poll(async () => {
        const payload = await (await request.get(`${origin}${pendingPath}`)).json();
        return (protocol === 'v2' ? payload.data : payload).length;
      }).toBe(1);
      const snapshot = page.waitForResponse((response) => response.url().startsWith(`${origin}${sessionsPath}?`) && response.request().method() === 'GET');
      await request.post(control, { data: { suppress: true, disconnect: true } });
      await snapshot;
      if (protocol === 'v2') {
        const mission = page.getByTestId('mission-tab');
        await expect(mission).toHaveAccessibleName('Mission. Conversations needing attention: 1');
        await mission.click();
        await page.getByRole('button', { name: '1 Attention' }).click();
        await page.getByRole('button', { name: /^Missed question, Needs attention/ }).click();
      } else {
        await openChatLibrary(page);
        await page.getByText('Missed question', { exact: true }).first().click();
      }
      await expect(page.getByText('Which implementation should be used?', { exact: true })).toBeVisible({ timeout: 15_000 });
      await page.getByText('Minimal', { exact: true }).click();
      await page.getByText('Submit answer', { exact: true }).click();
      await expect(page.getByText(/question resolved|selected Minimal/).first()).toBeVisible({ timeout: 20_000 });
      if (protocol === 'v2') {
        await page.getByTestId('mission-tab').click();
        await expect(page.getByRole('button', { name: '0 Attention' })).toBeVisible();
        await expect(page.getByRole('button', { name: '0 Running' })).toBeVisible();
      }
    } finally {
      server.kill('SIGTERM');
    }
  });
}


for (const protocol of ['v1', 'v2']) {
  test(`${protocol} silently stalled event stream is re-established and reconciles a missed blocker`, async ({ page, request }) => {
    const port = await getFreePort();
    const server = protocol === 'v2' ? spawnV2Server(port, 'question') : spawnV1Server(port, 'question');
    const origin = `http://127.0.0.1:${port}`;
    try {
      await resetScenario(request, 'happy-path');
      await waitForServer(request, `${origin}${protocol === 'v2' ? '/api/info' : '/path'}`);
      await openReadyChat(page);
      await connectToServer(page, origin);
      const control = `${origin}/__control/event-stream`;
      await expect.poll(async () => (await (await request.post(control, { data: { suppress: true, stall: true } })).json()).data.clients).toBeGreaterThan(0);
      // Create a pending interaction outside the selected chat. The stream is
      // open but silent, so only the liveness watchdog can re-establish it.
      const sessionsPath = protocol === 'v2' ? '/api/session' : '/session';
      const created = await (await request.post(`${origin}${sessionsPath}`, { data: { title: 'Stalled question' } })).json();
      const session = protocol === 'v2' ? created.data : created;
      await request.post(`${origin}${sessionsPath}/${session.id}/${protocol === 'v2' ? 'prompt' : 'prompt_async'}`, {
        data: protocol === 'v2' ? { text: 'Ask an implementation question' } : { parts: [{ type: 'text', text: 'Ask an implementation question' }] },
      });
      const pendingPath = protocol === 'v2' ? '/api/form?location[directory]=/workspace/demo-project' : '/question?directory=/workspace/demo-project';
      await expect.poll(async () => {
        const payload = await (await request.get(`${origin}${pendingPath}`)).json();
        return (protocol === 'v2' ? payload.data : payload).length;
      }).toBe(1);
      await expect.poll(async () => {
        const outcome = await (await request.post(control, { data: { suppress: true, stall: true } })).json();
        return outcome.data.subscribes;
      }, { timeout: 20_000 }).toBeGreaterThan(1);
      const snapshot = page.waitForResponse((response) => response.url().startsWith(`${origin}${sessionsPath}?`) && response.request().method() === 'GET');
      await request.post(control, { data: { suppress: false, stall: false } });
      await snapshot;
      await openChatLibrary(page);
      await page.getByText('Stalled question', { exact: true }).first().click();
      await expect(page.getByText('Which implementation should be used?', { exact: true })).toBeVisible({ timeout: 15_000 });
    } finally {
      server.kill('SIGTERM');
    }
  });
}

test('v2 network drop recovers the retained session without replaying the prompt', async ({ page, request }) => {
  const port = await getFreePort();
  const server = spawnV2Server(port, 'retry');
  const origin = `http://127.0.0.1:${port}`;
  try {
    await resetScenario(request, 'happy-path');
    await waitForServer(request, `${origin}/api/info`);
    await openReadyChat(page);
    await connectToServer(page, origin);
    await sendPrompt(page, 'Network drop recovery');
    await expect(page.getByText('Retry 2', { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.context().setOffline(true);
    await page.waitForTimeout(1500);
    await page.context().setOffline(false);
    await expect(page.getByText(/Recovered: Network drop recovery/).first()).toBeVisible({ timeout: 30_000 });
    const state = await (await request.get(`${origin}/__control/state`)).json();
    const prompts = Object.values(state.messagesBySession).flat()
      .filter((record) => record.type === 'user' && record.text === 'Network drop recovery');
    expect(prompts).toHaveLength(1);
  } finally {
    server.kill('SIGTERM');
  }
});

test('Mission surfaces background work, usage limits and automations', async ({ page, request }) => {
  const port = await getFreePort();
  const server = spawnV2Server(port, 'happy-path');
  const origin = `http://127.0.0.1:${port}`;
  try {
    await resetScenario(request, 'happy-path');
    await waitForServer(request, `${origin}/api/info`);
    await openReadyChat(page);
    await connectToServer(page, origin);
    await sendPrompt(page, 'Mission supervision');
    await expect(page.getByText(/Finished: Mission supervision/).first()).toBeVisible({ timeout: 20_000 });
    const sessions = await (await request.get(`${origin}/api/session?limit=1`)).json();
    const sessionID = sessions.data[0].id;
    await request.post(`${origin}/__control/background`, {
      data: {
        jobs: [{ kind: 'shell', id: 'job_e2e', sessionID, status: 'running', time: { started: Date.now() }, shellID: 'sh_e2e', command: 'bun run dev' }],
        automations: [{ id: 'aut_e2e', name: 'Nightly audit', projectID: 'project-demo', directory: '/workspace/demo-project', trigger: { type: 'every', every: '1 day' }, tz: 'UTC', action: { type: 'prompt' }, status: 'active', runCount: 2, nextDueAt: Date.now() + 86_400_000, lastRunAt: Date.now() - 86_400_000, lastOutcome: 'fired', time: { created: 1, updated: 2 } }],
      },
    });
    await page.getByTestId('mission-tab').click();
    await expect(page.getByRole('button', { name: '0 Attention' })).toBeVisible();
    await expect(page.getByRole('button', { name: '1 Running' })).toBeVisible();
    await expect(page.getByRole('button', { name: '0 Failed' })).toBeVisible();
    await expect(page.getByRole('button', { name: '0 Done' })).toBeVisible();
    await expect(page.getByTestId('mission-background')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('mission-background').click();
    await expect(page.getByTestId('background-job')).toContainText('bun run dev');
    await page.getByTestId('mission-background-sheet').getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(page.getByTestId('background-job')).toHaveCount(0, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '0 Running' })).toBeVisible();
    const usage = page.getByTestId('mission-usage');
    await expect(usage.getByTestId('mission-go-meter-rolling')).toContainText('12.5%');
    await usage.click();
    const usageSheet = page.getByTestId('mission-usage-sheet');
    await expect(usageSheet.getByText('OpenCode Go', { exact: true })).toBeVisible();
    await expect(usageSheet.getByText('5 hours', { exact: true })).toBeVisible();
    const { usageLimits } = await (await request.get(`${origin}/__control/state`)).json();
    usageLimits.go.weekly = { ...usageLimits.go.weekly, percent: 100, limited: true };
    const changed = await request.post(`${origin}/__control/background`, { data: { usageLimits } });
    expect(changed.ok()).toBe(true);
    await usageSheet.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(usageSheet.getByText('100% used', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(usageSheet).toHaveCount(0);
    await expect(usage.getByTestId('mission-go-meter-weekly')).toContainText('Limit reached');
    const tile = page.getByTestId('mission-automations');
    await expect(tile).toHaveAccessibleName('Active automations: 1');
    await tile.click();
    const automations = page.getByTestId('mission-automations-sheet');
    await expect(automations.getByText('Nightly audit', { exact: true })).toBeVisible();
    await expect(automations.getByText(/Every 1 day/)).toBeVisible();
    await automations.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(automations.getByText('No active automations in this scope.')).toBeVisible();
    await expect(tile).toHaveAttribute('aria-label', 'Active automations: 0');
    await automations.getByRole('button', { name: 'Paused and completed' }).click();
    await automations.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(automations.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await automations.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(tile).toHaveAccessibleName('Active automations: 1');

  } finally {
    server.kill('SIGTERM');
  }
});
