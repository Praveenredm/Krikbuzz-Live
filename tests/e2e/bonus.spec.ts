import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const evidenceDir = path.resolve('docs/bonus');
const capture = async (page: import('@playwright/test').Page, name: string) => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDir, name), fullPage: true });
};

test.beforeEach(async ({ request }) => {
  const login = await request.post('/api/auth/login', {
    data: { email: 'admin@krikbuzz.live', password: 'e2e-fixed-admin-password' },
  });
  const token = (await login.json()).token as string;
  const simulate = (data: Record<string, unknown>) => request.post('/api/matches/demo/simulate', {
    headers: { Authorization: `Bearer ${token}` }, data,
  });
  await simulate({ action: 'pause' });
  await simulate({ action: 'reset' });
  await simulate({ action: 'pause' });
});

test('PWA offline reload keeps scoreboard and full scorecard available', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.getByRole('region', { name: 'Live scoreboard' })).toBeVisible();
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Live scoreboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Full Scorecard' }).click();
  await expect(page.getByRole('dialog', { name: 'Full match scorecard' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Full Scorecard' })).toBeVisible();
  await capture(page, 'offline-scorecard.png');
});

test('wicket notification is created after enabling the bell', async ({ page, context, request }) => {
  await context.grantPermissions(['notifications']);
  await page.addInitScript(() => {
    (window as unknown as { __notifications: Array<{ title: string; body: string }> }).__notifications = [];
    class StubNotification {
      static permission = 'default';
      static async requestPermission() { StubNotification.permission = 'granted'; return 'granted'; }
      constructor(title: string, options: { body?: string }) {
        (window as unknown as { __notifications: Array<{ title: string; body: string }> }).__notifications.push({ title, body: options.body || '' });
      }
    }
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: StubNotification });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Enable wicket notifications' }).click();
  await expect(page.locator('.toast')).toContainText('Wicket push notifications enabled');
  const login = await request.post('/api/auth/login', {
    data: { email: 'admin@krikbuzz.live', password: 'e2e-fixed-admin-password' },
  });
  const token = (await login.json()).token as string;
  const wicket = await request.post('/api/matches/demo/simulate', {
    headers: { Authorization: `Bearer ${token}` }, data: { isWicket: true },
  });
  expect(wicket.ok()).toBeTruthy();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __notifications: unknown[] }).__notifications.length)).toBe(1);
  await capture(page, 'wicket-notification.png');
});

test('innings 1 completion shows a summary with three highlights in the feed', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', {
    data: { email: 'admin@krikbuzz.live', password: 'e2e-fixed-admin-password' },
  });
  const token = (await login.json()).token as string;
  for (let i = 0; i < 12; i += 1) {
    const response = await request.post('/api/matches/demo/simulate', {
      headers: { Authorization: `Bearer ${token}` }, data: { runs: 0 },
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.goto('/');
  const summary = page.getByRole('region', { name: 'Innings 1 summary' });
  await expect(summary).toBeVisible();
  await expect(summary.locator('li')).toHaveCount(3);
  await capture(page, 'innings-summary.png');
});

test('voice ask shows its fallback when SpeechRecognition is absent', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).SpeechRecognition;
    delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Ask AI' }).click();
  await page.getByRole('button', { name: 'Voice input unavailable in this browser' }).click();
  await expect(page.getByRole('alert')).toContainText('Voice input is not supported in this browser.');
  await capture(page, 'voice-fallback.png');
});
