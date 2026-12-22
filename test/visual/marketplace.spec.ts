import { expect, test } from '@playwright/test';
import { assertLayoutHealth, attachErrorWatchers, loginAs, resetHarness } from './helpers.js';

test.describe('Marketplace & Plugins', () => {
  test.beforeEach(async ({ page }) => {
    await resetHarness(page);
    await loginAs(page);
    await page.locator('#lc-nav .lc-nav-item[data-nav="marketplace"]').click();
    await page.waitForSelector('.lc-tabs .lc-tab');
  });

  test('All 5 tabs desktop light + installed actions single line + equal-height cards', async ({ page }) => {
    const errors = attachErrorWatchers(page);

    // 1. Installed
    await expect(page.locator('.lc-tab[data-tab="installed"]')).toHaveAttribute('aria-selected', 'true');
    await page.waitForSelector('#mp-body .lc-actions-group');
    const wrapChecks = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.lc-actions-group')];
      return rows.map((grp) => {
        const rects = [...grp.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().top));
        return { count: rects.length, tops: new Set(rects).size };
      });
    });
    expect(wrapChecks.length).toBeGreaterThan(5);
    for (const r of wrapChecks) {
      expect(r.tops, `Action buttons wrapped onto multiple lines: ${JSON.stringify(r)}`).toBe(1);
    }

    // Ensure no category tag, status badge, or capability chip wraps mid-word onto multiple lines
    const wrappedChips = await page.evaluate(() => {
      const bad: string[] = [];
      for (const el of document.querySelectorAll('#mp-body td .lc-tag, #mp-body td .lc-status, #mp-body td .lc-code-inline')) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
        if (lines.size > 1) bad.push(el.textContent?.trim() || el.tagName);
      }
      return bad;
    });
    expect(wrappedChips, `Chips wrapped onto multiple lines: ${wrappedChips.join(', ')}`).toEqual([]);

    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('marketplace-installed-light.png', { fullPage: true });

    // 2. Marketplace catalog cards equal height & aligned buttons
    await page.click('.lc-tab[data-tab="marketplace"]');
    await expect(page.locator('.lc-tab[data-tab="marketplace"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#mp-body .lc-grid .lc-panel')).toHaveCount(3);
    const cardGeometry = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#mp-body .lc-grid .lc-panel')];
      return cards.map((c) => {
        const r = c.getBoundingClientRect();
        const btn = c.querySelector('.lc-card-foot button')?.getBoundingClientRect();
        return { top: Math.round(r.top), height: Math.round(r.height), btnBottom: btn ? Math.round(btn.bottom) : 0 };
      });
    });
    const sameRow = cardGeometry.filter((c) => Math.abs(c.top - cardGeometry[0].top) <= 2);
    if (sameRow.length > 1) {
      const heights = new Set(sameRow.map((c) => c.height));
      const bottoms = new Set(sameRow.map((c) => c.btnBottom));
      expect(heights.size, `Catalog cards not equal height: ${JSON.stringify(sameRow)}`).toBe(1);
      expect(bottoms.size, `Catalog CTA buttons not aligned: ${JSON.stringify(sameRow)}`).toBe(1);
    }
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('marketplace-catalog-light.png', { fullPage: true });

    // 3. Capabilities provider <select> uniform widths
    await page.click('.lc-tab[data-tab="capabilities"]');
    await expect(page.locator('.lc-tab[data-tab="capabilities"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#mp-body select[data-bind]').first()).toBeVisible();
    const selectWidths = await page.evaluate(() => {
      return [...document.querySelectorAll('#mp-body select[data-bind]')].map((s) => Math.round(s.getBoundingClientRect().width));
    });
    expect(selectWidths.length).toBeGreaterThan(3);
    expect(Math.max(...selectWidths) - Math.min(...selectWidths), `Select widths varied: ${selectWidths.join(', ')}`).toBeLessThanOrEqual(4);
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('marketplace-capabilities-light.png', { fullPage: true });

    // 4. Dependency graph
    await page.click('.lc-tab[data-tab="graph"]');
    await expect(page.locator('.lc-tab[data-tab="graph"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.lc-graph-row').first()).toBeVisible();
    await expect(page.locator('#mp-body table tbody tr').first()).toBeVisible();
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('marketplace-graph-light.png', { fullPage: true });

    // 5. Logs (assert structure; timestamps vary per run)
    await page.click('.lc-tab[data-tab="logs"]');
    await expect(page.locator('.lc-tab[data-tab="logs"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#mp-body pre.lc-pre')).toBeVisible();
    await assertLayoutHealth(page);

    errors.assertClean();
  });

  test('Mobile 390px renders installed & capabilities as stacked cards', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    const page = await ctx.newPage();
    try {
      const errors = attachErrorWatchers(page);
      await loginAs(page);
      await page.locator('#lc-nav .lc-nav-item[data-nav="marketplace"]').click();
      await page.waitForSelector('#mp-body table');
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('marketplace-installed-mobile.png', { fullPage: true });

      await page.click('.lc-tab[data-tab="capabilities"]');
      await page.waitForSelector('#mp-body select[data-bind]');
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('marketplace-capabilities-mobile.png', { fullPage: true });
      errors.assertClean();
    } finally {
      await ctx.close();
    }
  });

  test('Plugin editor Create, Edit, invalid JSON inline error & 1280x600 scrollability', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 600 }, colorScheme: 'light' });
    const page = await ctx.newPage();
    try {
      const errors = attachErrorWatchers(page);
      await loginAs(page);
      await page.locator('#lc-nav .lc-nav-item[data-nav="marketplace"]').click();
      await page.waitForSelector('#mp-create-btn');

      // Create dialog
      await page.click('#mp-create-btn');
      const dialog = page.locator('#mp-editor-dialog');
      await expect(dialog).toBeVisible();
      await expect(page.locator('#mp-ed-title')).toHaveText('Create custom plugin');

      const scrollable = await dialog.evaluate((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          fitsViewport: r.bottom <= window.innerHeight + 1 && r.top >= -1,
          overflowY: cs.overflowY,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        };
      });
      expect(scrollable.fitsViewport, `Dialog overflowed 1280x600 viewport: ${JSON.stringify(scrollable)}`).toBe(true);
      expect(['auto', 'scroll']).toContain(scrollable.overflowY);

      // Invalid JSON inline error
      await page.fill('#mp-ed-form textarea[name="manifest"]', '{ invalid json ');
      await page.click('#mp-ed-save');
      await expect(page.locator('#mp-ed-err')).toBeVisible();
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('marketplace-editor-dialog-small.png');

      await page.click('#mp-ed-cancel');
      await expect(dialog).toBeHidden();

      // Edit existing plugin
      await page.locator('[data-act="edit"][data-id="renderer-json"]').click();
      await expect(dialog).toBeVisible();
      await expect(page.locator('#mp-ed-title')).toHaveText('Edit plugin: renderer-json');
      await page.click('#mp-ed-close');
      await expect(dialog).toBeHidden();

      errors.assertClean();
    } finally {
      await ctx.close();
    }
  });

  test('Install kanban-board from marketplace, verify board renders 3 columns, then uninstall', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    try {
      await page.click('.lc-tab[data-tab="marketplace"]');
      await page.waitForSelector('[data-install="kanban-board"]');
      await page.click('[data-install="kanban-board"]');
      await expect(page.locator('[data-install="kanban-board"]')).toHaveText('Installed & active');

      // Navigate to Pages -> UI Hardening Board
      await page.locator('#lc-nav .lc-nav-item[data-nav="pages"]').click();
      await page.locator('.lc-item-row', { hasText: 'UI Hardening Board' }).click();
      await expect(page.locator('#pg-main .lc-doc-bar h1')).toHaveText('UI Hardening Board');
      await expect(page.locator('#pg-content-area .lc-grid .lc-panel')).toHaveCount(3);
      await expect(page.locator('#pg-content-area .lc-board-card')).toHaveCount(5);
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('pages-kanban-board-light.png', { fullPage: true });
    } finally {
      // Uninstall cleanly so harness returns to initial state
      await page.request.delete('/api/kernel/plugins/kanban-board').catch(() => undefined);
    }
    errors.assertClean();
  });
});
