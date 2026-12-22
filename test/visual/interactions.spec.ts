import { expect, test } from '@playwright/test';
import { attachErrorWatchers, loginAs, resetHarness } from './helpers.js';

test.describe('Core interaction regressions', () => {
  test.beforeEach(async ({ page }) => {
    await resetHarness(page);
    await loginAs(page);
    await page.waitForSelector('.lc-item-row');
  });

  test('right-click context menu stays open after pointer release and Duplicate creates a copy', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    const row = page.locator('.lc-item-row', { hasText: 'Welcome to LibreCollab' });
    await row.click({ button: 'right' });

    const menu = page.locator('.lc-menu[role="menu"]');
    await expect(menu).toBeVisible();
    // Wait a moment after right-button release without moving cursor into the menu
    await page.waitForTimeout(300);
    await expect(menu).toBeVisible();

    await menu.getByRole('menuitem', { name: /Duplicate/i }).click();
    await expect(page.locator('#pg-main .lc-doc-bar h1')).toContainText('Welcome to LibreCollab (copy)');
    await expect(page.locator('.lc-item-row', { hasText: 'Welcome to LibreCollab (copy)' })).toBeVisible();
    errors.assertClean();
  });

  test('client error reporting posts to /api/kernel/logs/client and is queryable', async ({ page }) => {
    const sent = page.waitForResponse((res) => res.url().includes('/api/kernel/logs/client') && res.status() === 200);
    await page.evaluate(() => {
      (window as any).LibreCollab.reportError(new Error('Synthetic client trace'), { pluginId: 'test-probe' });
    });
    await sent;

    const logsData = await page.evaluate(async () => {
      const res = await fetch('/api/kernel/logs?source=client&q=Synthetic');
      return res.json();
    });
    expect(logsData.logs.length).toBeGreaterThanOrEqual(1);
    expect(logsData.logs[0].message).toContain('Synthetic client trace');
  });

  test('marketplace labels core plugins and supports pinned GitHub/URL dialog', async ({ page }) => {
    await page.getByRole('button', { name: /Marketplace/i }).click();
    await expect(page.locator('[data-tier="core"]')).toBeVisible();
    await expect(page.locator('#mp-setup-btn')).toBeVisible();
    await page.click('#mp-url-btn');
    await expect(page.getByRole('heading', { name: /Install from GitHub or URL/i })).toBeVisible();
    await expect(page.locator('input[name="ref"]')).toBeVisible();
    await expect(page.locator('input[name="expectedSha256"]')).toBeVisible();
  });
});
