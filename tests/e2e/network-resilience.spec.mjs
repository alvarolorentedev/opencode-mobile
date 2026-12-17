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
    const strip = overview.getByTestId('mission-summary');
    await expect(strip.getByRole('button')).toHaveCount(5);
    await expect(overview.getByTestId('mission-view-selector')).toHaveCount(0);
    for (const viewport of [{ width: 320, height: 568 }, { width: 393, height: 844 }]) {
      await page.setViewportSize(viewport);
      const buttons = await strip.getByRole('button').evaluateAll((elements) =>
        elements.map((element) => {
          const { top, width, height } = element.getBoundingClientRect();
          return { top, width, height, text: element.innerText };
        }));
      const widths = buttons.map(({ width }) => width);
      expect(new Set(buttons.map(({ top }) => top)).size).toBe(1);
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
      expect(buttons.every(({ width, height, text }) => width >= 48 && height >= 48 && /[\d—]$/.test(text.trim()))).toBe(true);
      await expect(strip.getByText(/^(Attention|Running|Failed|Done|Automations)$/)).toHaveCount(0);
      await expect(strip.getByTestId('mission-status-attention')).toHaveAccessibleName(/^(\d+ Attention|Attention, Unknown)$/);
    }
    const chart = overview.getByTestId('mission-activity-chart');
    await expect(chart.getByTestId('mission-activity-total')).toHaveText(/[1-9]/);
    await overview.getByTestId('mission-contributions-chart').scrollIntoViewIfNeeded();
    await expect(overview.getByTestId('mission-contributions-chart')).toBeInViewport({ ratio: 1 });
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.getByTestId('mission-activity-bar-chart')).toBeInViewport({ ratio: 1 });
    await expect.poll(() => chart.getByTestId('mission-activity-bar-chart')
      .evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(150);
    await chart.getByTestId('mission-activity-select').click();
    const selector = page.getByTestId('mission-activity-selector');
    await selector.getByRole('button', { name: 'Cost', exact: true }).click();
    await selector.getByRole('button', { name: '1h', exact: true }).click();
    await expect(selector.getByRole('button', { name: '1h', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await selector.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(chart.getByText('recorded cost', { exact: true })).toBeVisible();
    await expect(chart.getByTestId('mission-activity-select')).toHaveAccessibleName('Cost · 1h');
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
