import { expect, test } from '@playwright/test';
import { assertLayoutHealth, attachErrorWatchers, loginAs, resetHarness } from './helpers.js';

test.describe('Authentication & Setup flows', () => {
  test.beforeEach(async ({ page }) => {
    await resetHarness(page);
  });

  test.afterEach(async ({ page }) => {
    await page.request.post('/__test/setup', { data: { setupNeeded: false } });
  });

  test('Sign-in desktop light', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await page.goto('/');
    await page.waitForSelector('#lc-auth-form');
    await expect(page.locator('#lc-app')).toBeHidden();
    await expect(page.locator('#lc-auth')).toBeVisible();
    await assertLayoutHealth(page, { checkAuthInViewport: true });
    await expect(page).toHaveScreenshot('auth-signin-desktop-light.png', { fullPage: true });
    errors.assertClean();
  });

  test('Sign-in desktop dark (OS dark mode)', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const page = await ctx.newPage();
    try {
      const errors = attachErrorWatchers(page);
      await page.goto('/');
      await page.waitForSelector('#lc-auth-form');
      await expect(page.locator('#lc-app')).toBeHidden();
      await assertLayoutHealth(page, { checkAuthInViewport: true });
      await expect(page).toHaveScreenshot('auth-signin-desktop-dark.png', { fullPage: true });
      errors.assertClean();
    } finally {
      await ctx.close();
    }
  });

  test('Sign-in tablet 768x1024 and mobile 390x844', async ({ browser }) => {
    for (const vp of [
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'mobile', width: 390, height: 844 },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, colorScheme: 'light' });
      const page = await ctx.newPage();
      try {
        const errors = attachErrorWatchers(page);
        await page.goto('/');
        await page.waitForSelector('#lc-auth-form');
        await assertLayoutHealth(page, { checkAuthInViewport: true });
        await expect(page).toHaveScreenshot(`auth-signin-${vp.name}-light.png`, { fullPage: true });
        errors.assertClean();
      } finally {
        await ctx.close();
      }
    }
  });

  test('First-boot Setup mode light and dark', async ({ browser }) => {
    for (const scheme of ['light', 'dark'] as const) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
      const page = await ctx.newPage();
      try {
        await page.request.post('/__test/setup', { data: { setupNeeded: true } });
        const errors = attachErrorWatchers(page);
        await page.goto('/');
        await page.waitForSelector('#lc-auth-form input[name="name"]');
        await expect(page.getByRole('heading', { name: 'Initialize instance' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Create owner account' })).toBeVisible();
        await assertLayoutHealth(page, { checkAuthInViewport: true });
        await expect(page).toHaveScreenshot(`auth-setup-desktop-${scheme}.png`, { fullPage: true });
        errors.assertClean();
      } finally {
        await ctx.close();
      }
    }
  });

  test('Invalid login shows inline error without breaking layout', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await page.goto('/');
    await page.waitForSelector('#lc-auth-form');
    await page.fill('#lc-auth-form input[name="email"]', 'owner@librecollab.test');
    await page.fill('#lc-auth-form input[name="password"]', 'WrongPassword99');
    await page.click('#lc-auth-form button[type="submit"]');
    const errEl = page.locator('#lc-auth-err');
    await expect(errEl).toBeVisible();
    await expect(errEl).toContainText('Invalid email or password');
    await assertLayoutHealth(page, { checkAuthInViewport: true });
    await expect(page).toHaveScreenshot('auth-signin-error.png', { fullPage: true });
    errors.assertClean({
      allowStatuses: [/^401 .*\/api\/auth\/login$/],
      allowConsole: [/401 \(Unauthorized\)/, /Failed to load resource.*401/],
    });
  });

  test('Sign-in clears auth DOM and sign-out closes SSE cleanly with no stale app DOM', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await loginAs(page);

    await expect(page.locator('#lc-auth')).toBeHidden();
    await expect(page.locator('#lc-auth')).toBeEmpty();
    await expect(page.locator('#lc-app')).toBeVisible();
    await assertLayoutHealth(page);

    errors.reset();
    await page.click('#lc-logout-btn');
    await page.waitForSelector('#lc-auth-form');

    await expect(page.locator('#lc-app')).toBeHidden();
    await expect(page.locator('#lc-main')).toBeEmpty();
    await expect(page.locator('#lc-nav')).toBeEmpty();
    await expect(page.locator('#lc-topbar-left')).toBeEmpty();
    await expect(page.locator('#lc-topbar-right')).toBeEmpty();
    await assertLayoutHealth(page, { checkAuthInViewport: true });

    // Wait 4s to confirm EventSource does not reconnect and spam 401s
    await page.waitForTimeout(4000);
    errors.assertClean();
  });
});
