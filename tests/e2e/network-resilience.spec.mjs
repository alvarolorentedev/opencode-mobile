import { expect, test } from './helpers/fixtures.mjs';

import {
  connectToServer,
  getFreePort,
  openReadyChat,
  resetScenario,
  seedOnboarding,
  sendPrompt,
  spawnV2Server,
  waitForServer,
} from './helpers/flows.mjs';

test.beforeEach(async ({ page }, info) => {
  await seedOnboarding(page, info);
});

test('4G latency keeps chat usable and completes a prompt', async ({ page, request }) => {
  const port = await getFreePort();
  const server = spawnV2Server(port);
  const origin = `http://127.0.0.1:${port}`;
  try {
    await resetScenario(request, 'happy-path');
    await waitForServer(request, `${origin}/api/info`);
    await openReadyChat(page);
    await connectToServer(page, origin);
    await request.post(`${origin}/__control/network`, { data: { latencyMs: 120, jitterMs: 30 } });

    await sendPrompt(page, 'Complete over congested 4G');
    await expect(page.getByText(/Finished: Complete over congested 4G/).first()).toBeVisible({ timeout: 45_000 });
  } finally {
    await request.post(`${origin}/__control/network`, { data: {} }).catch(() => undefined);
    server.kill('SIGTERM');
  }
});

test('offline prompt is queued and delivered once after connectivity returns', async ({ page, request }) => {
  const port = await getFreePort();
  const server = spawnV2Server(port);
  const origin = `http://127.0.0.1:${port}`;
  try {
    await resetScenario(request, 'happy-path');
    await waitForServer(request, `${origin}/api/info`);
    await openReadyChat(page);
    await connectToServer(page, origin);

    await page.context().setOffline(true);
    await sendPrompt(page, 'Queued while offline');
    await expect(page.getByTestId('pending-prompts')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Queued/).first()).toBeVisible({ timeout: 15_000 });

    await page.context().setOffline(false);
    await expect(page.getByText(/Finished: Queued while offline/).first()).toBeVisible({ timeout: 45_000 });
    await page.getByTestId('mission-tab').click();
    const overview = page.getByTestId('mission-control');
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      const size = await overview.evaluate((element) => ({ height: element.clientHeight, content: element.scrollHeight }));
      expect(size.content).toBeLessThanOrEqual(size.height + 1);
    }
    await page.getByTestId('mission-activity-open').click();
    const chart = page.getByTestId('mission-activity-chart');
    await expect(chart.getByTestId('mission-activity-total')).toHaveText(/[1-9]/);
    await expect(chart.getByTestId('mission-activity-bar-chart')).toBeVisible();
    await expect(page.getByTestId('mission-activity-sheet-sheet').getByTestId('mission-contributions-chart')).toBeVisible();
    await chart.getByRole('button', { name: 'Cost' }).click();
    await expect(chart.getByText('recorded cost', { exact: true })).toBeVisible();
    await chart.getByRole('button', { name: '1h', exact: true }).click();
    await expect(chart.getByRole('button', { name: '1h', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.context().setOffline(true);
    await expect(chart.getByText('Activity data is unavailable.')).toBeVisible();
    await page.context().setOffline(false);

    const state = await (await request.get(`${origin}/__control/state`)).json();
    const prompts = Object.values(state.messagesBySession).flat()
      .filter((record) => record.type === 'user' && record.text === 'Queued while offline');
    expect(prompts).toHaveLength(1);
  } finally {
    await page.context().setOffline(false).catch(() => undefined);
    server.kill('SIGTERM');
  }
});
