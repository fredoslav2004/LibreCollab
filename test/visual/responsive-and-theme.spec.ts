import { expect, test } from '@playwright/test';
import { assertLayoutHealth, attachErrorWatchers, loginAs, resetHarness } from './helpers.js';

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '390x844', width: 390, height: 844 },
];

const PAGES = ['pages', 'marketplace', 'mcp', 'access'] as const;

test.describe('Responsive & Theme Matrix', () => {
  test.beforeEach(async ({ page }) => {
    await resetHarness(page);
  });

  for (const vp of VIEWPORTS) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`${vp.name} ${scheme} across all primary sections`, async ({ browser }) => {
        const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, colorScheme: scheme });
        const page = await ctx.newPage();
        try {
          const errors = attachErrorWatchers(page);
          await loginAs(page);

          for (const navId of PAGES) {
            await page.locator(`#lc-nav .lc-nav-item[data-nav="${navId}"]`).click();
            if (navId === 'pages') {
              await page.waitForSelector('.lc-item-row');
              await page.locator('.lc-item-row', { hasText: 'Welcome to LibreCollab' }).click();
              await expect(page.locator('#pg-content-area .lc-diagram svg').first()).toBeVisible();
            } else if (navId === 'marketplace') {
              await page.waitForSelector('.lc-tab[data-tab="installed"]');
            } else if (navId === 'mcp') {
              await page.waitForSelector('#mcp-copy');
            } else {
              await page.waitForSelector('#ac-tok-form');
            }

            await assertLayoutHealth(page);

            if (vp.name === '1440x900' && scheme === 'dark') {
              await expect(page).toHaveScreenshot(`matrix-${navId}-1440-dark.png`, { fullPage: true });
            } else if (vp.name === '768x1024' && scheme === 'light') {
              await expect(page).toHaveScreenshot(`matrix-${navId}-768-light.png`, { fullPage: true });
            } else if (vp.name === '390x844' && scheme === 'dark' && navId === 'access') {
              await expect(page).toHaveScreenshot('matrix-access-390-dark.png', { fullPage: true });
            } else if (vp.name === '390x844' && scheme === 'light' && (navId === 'pages' || navId === 'mcp' || navId === 'access')) {
              await expect(page).toHaveScreenshot(`matrix-${navId}-390-light.png`, { fullPage: true });
            }
          }

          errors.assertClean();
        } finally {
          await ctx.close();
        }
      });
    }
  }

  test('Sticky rail remains visible when scrolled on desktop & OS dark toggle button works first click', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 700 }, colorScheme: 'dark' });
    const page = await ctx.newPage();
    try {
      const errors = attachErrorWatchers(page);
      await loginAs(page);

      // Verify empty localStorage still reads OS dark mode and shows "Light" button
      const storedBefore = await page.evaluate(() => localStorage.getItem('lc_theme'));
      expect(storedBefore).toBeNull();
      await expect(page.locator('#lc-theme-btn')).toHaveText('Light');

      // First click immediately switches to light and stores 'light'
      await page.click('#lc-theme-btn');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.locator('#lc-theme-btn')).toHaveText('Dark');
      expect(await page.evaluate(() => localStorage.getItem('lc_theme'))).toBe('light');

      // Second click returns to OS dark and removes lc_theme override
      await page.click('#lc-theme-btn');
      await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'light');
      await expect(page.locator('#lc-theme-btn')).toHaveText('Light');
      expect(await page.evaluate(() => localStorage.getItem('lc_theme'))).toBeNull();

      // Check sticky rail stays in view after scrolling Marketplace Installed down
      await page.locator('#lc-nav .lc-nav-item[data-nav="marketplace"]').click();
      await page.waitForSelector('#mp-body table');
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(100);
      const railBox = await page.locator('.lc-rail').boundingBox();
      const statusBox = await page.locator('#lc-status').boundingBox();
      expect(railBox && railBox.y >= -2 && railBox.y <= 2, `Rail not sticky: ${JSON.stringify(railBox)}`).toBe(true);
      expect(statusBox && statusBox.y + statusBox.height <= 702, `Rail footer off-screen: ${JSON.stringify(statusBox)}`).toBe(true);

      await expect(page).toHaveScreenshot('sticky-rail-scrolled-dark.png');
      errors.assertClean();
    } finally {
      await ctx.close();
    }
  });
});
