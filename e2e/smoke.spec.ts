import { test, expect } from '@playwright/test';

test.describe('Smoke Tests', () => {
  test('homepage loads and shows title', async ({ page }) => {
    await page.goto('/');
    // Page should load without errors
    await expect(page).toHaveTitle(/FPL/i);
    // Navigation should be visible
    await expect(page.locator('text=FPLGRID').first()).toBeVisible();
  });

  test('navigation links work', async ({ page }) => {
    await page.goto('/');

    // Click Players link
    await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Players' }).click();
    await page.waitForURL('**/players');
    await expect(page.locator('h1, h2, h3').first()).toBeVisible();

    // Click Fixtures link
    await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Fixtures' }).click();
    await page.waitForURL('**/fixtures');

    // Click Live link
    await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Live' }).click();
    await page.waitForURL('**/live');

    // Click Optimizer link
    await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Optimizer' }).click();
    await page.waitForURL('**/optimizer');

    // Click Dashboard (home)
    await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Dashboard' }).click();
    await page.waitForURL('/');
  });

  test('404 page renders for unknown routes', async ({ page }) => {
    const response = await page.goto('/this-page-does-not-exist');
    expect(response?.status()).toBe(404);
    await expect(page.locator('text=Page Not Found').first()).toBeVisible();
  });

  test('skip to content link exists', async ({ page }) => {
    await page.goto('/');
    const skipLink = page.locator('a[href="#main-content"]');
    await expect(skipLink).toHaveCount(1);
  });

  test('theme toggle cycles themes', async ({ page }) => {
    await page.goto('/');
    const themeBtn = page.locator('button[aria-label^="Theme:"]');
    await expect(themeBtn).toBeVisible();

    // Click to cycle through themes
    await themeBtn.click();
    const label1 = await themeBtn.getAttribute('aria-label');
    await themeBtn.click();
    const label2 = await themeBtn.getAttribute('aria-label');
    await themeBtn.click();
    const label3 = await themeBtn.getAttribute('aria-label');

    // All three labels should be different
    expect(new Set([label1, label2, label3]).size).toBe(3);
  });
});

test.describe('Player Detail Page', () => {
  test('player page loads with valid ID', async ({ page }) => {
    // Use a known player ID (Salah = 328, Haaland = 351 — varies by season)
    // Just test that /players/1 doesn't crash
    const response = await page.goto('/players/1');
    // Should load (200) or show player not found — not a server error
    expect(response?.status()).toBeLessThan(500);
  });
});

test.describe('Optimizer Page', () => {
  test('optimizer loads with mode tabs', async ({ page }) => {
    await page.goto('/optimizer');
    await expect(page.getByRole('tab', { name: 'My starting XI' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Transfers', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Squad builder' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Chip strategy' })).toBeVisible();
  });

  test('optimizer modes switch on click', async ({ page }) => {
    await page.goto('/optimizer');
    await page.getByRole('tab', { name: 'Chip strategy' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Chip strategy' })).toBeVisible();
    await page.getByRole('tab', { name: 'Chip strategy' }).press('Home');
    await expect(page.getByRole('tab', { name: 'My starting XI' })).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('Health Check', () => {
  test('health endpoint returns valid response', async ({ request }) => {
    const response = await request.get('/api/health');
    expect(response.status()).toBeLessThanOrEqual(503);

    const body = await response.json();
    expect(body).toHaveProperty('status');
    expect(body).toHaveProperty('timestamp');
    expect(body).toHaveProperty('version');
    expect(body).toHaveProperty('checks');
    expect(['ok', 'degraded']).toContain(body.status);
  });
});
