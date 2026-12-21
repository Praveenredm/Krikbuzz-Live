import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('fan journey: signup, prediction, chat, wicket notification, and reset continuity', async ({ page, request }) => {
  const adminLogin = await request.post('/api/auth/login', {
    data: { email: 'admin@krikbuzz.live', password: 'e2e-fixed-admin-password' },
  });
  expect(adminLogin.ok()).toBeTruthy();
  const adminToken = (await adminLogin.json()).token as string;
  const admin = (action: Record<string, unknown>) => request.post('/api/matches/demo/simulate', {
    headers: { Authorization: `Bearer ${adminToken}` }, data: action,
  });
  await admin({ action: 'pause' });
  await admin({ action: 'reset' });
  await admin({ action: 'pause' });

  await page.goto('/');
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([]);

  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByRole('button', { name: 'Sign Up' }).click();
  const email = `fan-${Date.now()}@example.test`;
  await page.getByLabel('Display Name').fill('Boundary Fan');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('fan-password-123');
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page.getByText('Boundary Fan')).toBeVisible();

  const stateResponse = await request.get('/api/matches/demo');
  const state = (await stateResponse.json()).state;
  const innings = state.currentInnings;
  const currentOverStarted = state.currentScore.legalBalls > state.currentOver * 6 ||
    Object.hasOwn(state.currentScore.overRuns, String(state.currentOver));
  const nextOver = state.currentOver + (currentOverStarted ? 2 : 1);
  await page.getByRole('radio', { name: /0-5/ }).click();
  await page.getByRole('button', { name: `Lock "0-5" for Over ${nextOver}` }).click();
  await expect(page.locator('.notice-banner.success')).toContainText(`Locked in 0-5 for Inn ${innings}, Over ${nextOver}`);

  for (let i = 0; i < 6; i += 1) {
    const response = await admin({ runs: 0 });
    expect(response.ok()).toBeTruthy();
  }
  await page.getByRole('tab', { name: 'Board' }).click();
  await expect(page.locator('[aria-label="Prediction leaderboard"]')).toContainText('Boundary Fan');
  await expect(page.locator('[aria-label="Prediction leaderboard"]')).toContainText('10');

  await page.getByRole('tab', { name: 'Chat' }).click();
  await page.getByLabel('Chat message').fill('What a brilliant over!');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('What a brilliant over!')).toBeVisible();

  const wicketResponse = await admin({ isWicket: true });
  expect(wicketResponse.ok()).toBeTruthy();
  await expect(page.locator('.toast')).toContainText('WICKET!');

  await admin({ action: 'reset' });
  await admin({ action: 'pause' });
  for (let i = 0; i < 5; i += 1) await admin({ runs: 0 });
  await expect(page.locator('.ball-item')).toHaveCount(5);
  const uiSeqs = await page.locator('.ball-item').evaluateAll((items) => items.map((item) => {
    const label = item.querySelector('.ball-over')?.textContent || '';
    return Number(label.match(/#(\d+)/)?.[1]);
  }).sort((a, b) => a - b));
  const apiBalls = (await (await request.get('/api/matches/demo/balls?since=0')).json()).balls;
  expect(uiSeqs).toEqual(apiBalls.map((ball: { seq: number }) => ball.seq));
  expect(uiSeqs).toEqual([1, 2, 3, 4, 5]);
});
