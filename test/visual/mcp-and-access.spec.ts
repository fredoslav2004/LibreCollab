import { expect, test } from '@playwright/test';
import { assertLayoutHealth, attachErrorWatchers, loginAs, resetHarness } from './helpers.js';

test.describe('MCP & Access Controls', () => {
  test.beforeEach(async ({ page }) => {
    await resetHarness(page);
  });

  test('MCP page copy, clipboard toast, live tools and resources tables', async ({ context, page }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const errors = attachErrorWatchers(page);
    await loginAs(page);

    await page.locator('#lc-nav .lc-nav-item[data-nav="mcp"]').click();
    await page.waitForSelector('#mcp-copy');

    await expect(page.locator('#lc-main')).toContainText('Access & Tokens');
    await expect(page.locator('#lc-main')).not.toContainText('Users & Tokens');
    await expect(page.locator('#mcp-ep')).toContainText('/mcp');
    await expect(page.locator('#mcp-body table').first().locator('tbody tr').first()).toBeVisible();

    // Ensure provider plugin id isn't wrapped mid-hyphen
    const wrappedPlugins = await page.evaluate(() => {
      const bad: string[] = [];
      for (const td of document.querySelectorAll('#mcp-body td[data-label="Provider plugin"]')) {
        const range = document.createRange();
        range.selectNodeContents(td);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
        if (lines.size > 1) bad.push(td.textContent?.trim() || '');
      }
      return bad;
    });
    expect(wrappedPlugins, `Provider plugin cells wrapped: ${wrappedPlugins.join(', ')}`).toEqual([]);

    await page.click('#mcp-copy');
    await expect(page.locator('#lc-toasts')).toContainText('Copied MCP config');

    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('mcp-desktop-light.png', { fullPage: true });
    errors.assertClean();
  });

  test('Access & Tokens owner view: token reveal callout word wrapping, users, RBAC roles', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await loginAs(page);

    await page.locator('#lc-nav .lc-nav-item[data-nav="access"]').click();
    await page.waitForSelector('#ac-tok-form');

    await expect(page.getByRole('heading', { name: 'API & MCP tokens' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'RBAC Roles' })).toBeVisible();
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('access-owner-light.png', { fullPage: true });

    // Create token and verify reveal callout keeps English words intact while wrapping only <code>
    await page.fill('#ac-tok-form input[name="name"]', 'Playwright Temp Token');
    await page.click('#ac-tok-form button[type="submit"]');
    const reveal = page.locator('#ac-tok-reveal');
    await expect(reveal).toBeVisible();
    const calloutBreak = await reveal.evaluate((el) => getComputedStyle(el).wordBreak);
    expect(calloutBreak).not.toBe('break-all');
    await assertLayoutHealth(page);

    // Mask generated secret value inside reveal callout and table row
    await expect(page).toHaveScreenshot('access-token-reveal-light.png', {
      fullPage: true,
      mask: [page.locator('#ac-tok-reveal code'), page.locator('#ac-body table').first().locator('tbody tr')],
    });

    // Add and delete a user
    await page.fill('#ac-user-form input[name="name"]', 'Temp User');
    await page.fill('#ac-user-form input[name="email"]', 'temp@librecollab.test');
    await page.fill('#ac-user-form input[name="password"]', 'TempPass123!');
    await page.click('#ac-user-form button[type="submit"]');
    await expect(page.locator('#ac-body')).toContainText('temp@librecollab.test');

    // Update role on temp user
    const roleInput = page.locator('input[aria-label="Roles for temp@librecollab.test"]');
    await roleInput.fill('editor, viewer');
    await roleInput.dispatchEvent('change');
    await expect(page.locator('#lc-toasts')).toContainText('Updated user roles');

    // Delete temp user
    const tempRow = page.locator('#ac-body tr', { hasText: 'temp@librecollab.test' });
    await tempRow.locator('[data-del-user]').click();
    await page.locator('dialog[open] button', { hasText: 'Delete user' }).click();
    await expect(page.locator('#ac-body')).not.toContainText('temp@librecollab.test');

    errors.assertClean();
  });

  test('Viewer role hides admin/MCP/marketplace sections with zero 403 errors', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await loginAs(page, 'viewer@librecollab.test', 'Password123!');

    await expect(page.locator('#lc-nav .lc-nav-item[data-nav="pages"]')).toBeVisible();
    await expect(page.locator('#lc-nav .lc-nav-item[data-nav="access"]')).toBeVisible();
    await expect(page.locator('#lc-nav .lc-nav-item[data-nav="marketplace"]')).toHaveCount(0);
    await expect(page.locator('#lc-nav .lc-nav-item[data-nav="mcp"]')).toHaveCount(0);

    await page.locator('#lc-nav .lc-nav-item[data-nav="access"]').click();
    await page.waitForSelector('#ac-tok-form');
    await expect(page.getByRole('heading', { name: 'Users' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'RBAC Roles' })).toHaveCount(0);
    await expect(page.locator('#ac-body')).toContainText('viewer@librecollab.test');

    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('access-viewer-light.png', { fullPage: true });
    errors.assertClean();
  });
});
