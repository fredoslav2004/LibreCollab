import { expect, test, type Page } from '@playwright/test';
import { assertLayoutHealth, attachErrorWatchers, loginAs, resetHarness } from './helpers.js';

async function selectPageItem(page: Page, title: string) {
  await page.locator('.lc-item-row', { hasText: title }).click();
  await expect(page.locator('#pg-main .lc-doc-bar h1')).toHaveText(title);
}

test.describe('Pages & Content Renderers', () => {
  test.beforeEach(async ({ page }) => {
    await resetHarness(page);
    await loginAs(page);
    await page.waitForSelector('.lc-item-row');
  });

  test('Welcome Markdown + Mermaid SVG & live theme re-render', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await selectPageItem(page, 'Welcome to LibreCollab');

    const svg = page.locator('#pg-content-area .lc-diagram svg').first();
    await expect(svg).toBeVisible();
    await expect
      .poll(async () => {
        const b = await svg.boundingBox().catch(() => null);
        return Boolean(b && b.width > 120 && b.height > 80);
      })
      .toBe(true);
    const lightSvgId = await svg.getAttribute('id');
    const lightFill = await svg.locator('rect').first().evaluate((el) => getComputedStyle(el).fill);

    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-welcome-light.png', { fullPage: true });

    // Toggle theme and verify Mermaid re-renders live with dark theme
    await page.click('#lc-theme-btn');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect
      .poll(async () => page.locator('#pg-content-area .lc-diagram svg').first().getAttribute('id'), { timeout: 10_000 })
      .not.toBe(lightSvgId);
    await expect
      .poll(async () => page.locator('#pg-content-area .lc-diagram svg rect').first().evaluate((el) => getComputedStyle(el).fill), { timeout: 10_000 })
      .not.toBe(lightFill);
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-welcome-dark.png', { fullPage: true });

    errors.assertClean();
  });

  test('ADR-0001 renders array consequences as bullet list + Links panel', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await selectPageItem(page, 'ADR-0001: Pure Capability Kernel');

    const bullets = page.locator('#pg-content-area ul li');
    await expect(bullets.filter({ hasText: 'Plugins hot-reload with automatic rollback' })).toHaveCount(1);
    await expect(bullets.filter({ hasText: 'Backing PostgreSQL and Redis adapters remain swappable' })).toHaveCount(1);
    await expect(page.locator('#pg-content-area')).toContainText('Links');
    await expect(page.locator('#pg-content-area')).toContainText('documents: ADR-0001: Pure Capability Kernel → Welcome to LibreCollab');

    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-adr-0001-light.png', { fullPage: true });
    errors.assertClean();
  });

  test('ADR-0002 renders string consequences cleanly', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await selectPageItem(page, 'ADR-0002: Realtime SSE Events');
    await expect(page.locator('#pg-content-area p').filter({ hasText: 'Disconnect EventSource on sign-out' })).toHaveCount(1);
    await assertLayoutHealth(page);
    errors.assertClean();
  });

  test('Standalone Mermaid sequence diagram renders SVG', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await selectPageItem(page, 'Plugin Lifecycle Sequence');
    const svg = page.locator('#pg-content-area .lc-diagram svg').first();
    await expect(svg).toBeVisible();
    const box = await svg.boundingBox();
    expect(box && box.width > 150 && box.height > 100).toBe(true);
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-mermaid-sequence-light.png', { fullPage: true });
    errors.assertClean();
  });

  test('Broken Mermaid shows escaped error (no XSS) and leaves no stray DOM nodes', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    let alertFired = false;
    page.on('dialog', (d) => {
      alertFired = true;
      void d.dismiss();
    });

    await selectPageItem(page, 'Broken Mermaid Syntax');
    const errBox = page.locator('#pg-content-area .lc-error');
    await expect(errBox).toBeVisible();
    await expect(errBox).toContainText('Mermaid syntax error');
    expect(alertFired, 'XSS alert must not fire').toBe(false);
    await expect(page.locator('#pg-content-area img[onerror]')).toHaveCount(0);

    // Check Mermaid 13 did not leave orphan error divs/svgs attached directly to document.body
    const strayMermaidNodes = await page.evaluate(() => {
      return [...document.body.children]
        .filter((el) => el.id.startsWith('d') || el.id.includes('lc-mmd') || el.querySelector('.error-icon, .error-text'))
        .map((el) => `${el.tagName}#${el.id}.${el.className}`);
    });
    expect(strayMermaidNodes, `Stray Mermaid error DOM nodes on body: ${strayMermaidNodes.join(', ')}`).toEqual([]);

    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-mermaid-error-light.png', { fullPage: true });
    errors.assertClean();
  });

  test('PlantUML mocked SVG success and mocked 502 error states', async ({ page }) => {
    const errors = attachErrorWatchers(page);

    await page.route('**/api/plantuml/svg', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120"><rect x="10" y="20" width="90" height="44" rx="6" fill="#eef2ff" stroke="#3730a3"/><text x="55" y="47" text-anchor="middle" font-size="13" fill="#1e1b4b">Traefik</text><line x1="100" y1="42" x2="195" y2="42" stroke="#3730a3" stroke-width="2"/><polygon points="195,37 205,42 195,47" fill="#3730a3"/><rect x="206" y="20" width="104" height="44" rx="6" fill="#ecfdf5" stroke="#065f46"/><text x="258" y="47" text-anchor="middle" font-size="13" fill="#064e3b">LibreCollab</text></svg>',
        }),
      });
    });

    await selectPageItem(page, 'Deployment Flow (PlantUML)');
    await expect(page.locator('#pg-content-area .lc-diagram svg')).toBeVisible();
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-plantuml-ok-light.png', { fullPage: true });
    errors.assertClean();

    // Now test 502 error state
    await page.unroute('**/api/plantuml/svg');
    await page.route('**/api/plantuml/svg', async (route) => {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Upstream PlantUML server unavailable' }),
      });
    });
    await selectPageItem(page, 'Kernel Config JSON');
    await selectPageItem(page, 'Deployment Flow (PlantUML)');
    await expect(page.locator('#pg-content-area .lc-error')).toContainText('Upstream PlantUML server unavailable');
    await assertLayoutHealth(page);
    errors.assertClean({
      allowStatuses: [/^502 .*\/api\/plantuml\/svg$/],
      allowConsole: [/502/, /Failed to load resource.*502/],
    });
  });

  test('JSON valid and invalid render states', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await selectPageItem(page, 'Kernel Config JSON');
    await expect(page.locator('#pg-content-area pre')).toContainText('"hotReload": true');
    await assertLayoutHealth(page);

    await selectPageItem(page, 'Invalid JSON Sample');
    await expect(page.locator('#pg-content-area .lc-error')).toContainText('Invalid JSON');
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-json-invalid-light.png', { fullPage: true });
    errors.assertClean();
  });

  test('Search filter, space filter, and empty state', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await page.selectOption('#pg-space', 'architecture');
    await expect(page.locator('.lc-item-row')).toHaveCount(2);

    await page.fill('#pg-search', 'no-such-page-xyz');
    await expect(page.locator('.lc-item-row')).toHaveCount(0);
    await expect(page.locator('#pg-list')).toContainText('No items match your filter.');
    await expect(page.locator('#pg-main')).toContainText('No item selected');
    await assertLayoutHealth(page);

    await page.fill('#pg-search', '');
    await page.selectOption('#pg-space', '');
    await expect(page.locator('.lc-item-row')).toHaveCount(9);
    errors.assertClean();
  });

  test('Edit mode saves v3 and History shows revisions', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await selectPageItem(page, 'Welcome to LibreCollab');

    await page.click('[data-mode="edit"]');
    await expect(page.locator('#pg-content-area .lc-editor')).toBeVisible();
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-edit-light.png', { fullPage: true });

    await page.fill('#pg-content-area [data-field="note"]', 'Visual test revision');
    await page.fill('#pg-content-area .lc-editor-textarea', '# Welcome to LibreCollab\n\nUpdated by visual test.');
    await page.click('#pg-content-area [data-save]');
    await expect(page.locator('.lc-doc-meta')).toContainText('v3');
    await expect(page.locator('#pg-content-area')).toContainText('Updated by visual test.');

    await page.click('[data-mode="revisions"]');
    await expect(page.locator('#pg-content-area .lc-panel')).toHaveCount(3);
    await expect(page.locator('#pg-content-area')).toContainText('Visual test revision');
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-history-light.png', { fullPage: true, mask: [page.locator('#pg-content-area .lc-kv-row .lc-muted')] });
    errors.assertClean();
  });

  test('New item inline composer cancel, create, and soft-delete Undo', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    const editor = page.locator('#pg-main .lc-editor');

    // Open and cancel back to document view
    await page.click('#pg-new');
    await expect(editor).toBeVisible();
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('pages-new-dialog-light.png');
    await page.click('#pg-main [data-cancel]');
    await expect(editor).toBeHidden();

    // Create a new item
    await page.click('#pg-new');
    await page.fill('#pg-main .lc-editor-title', 'Visual Created Note');
    await page.fill('#pg-main [data-field="space"]', 'general');
    await page.fill('#pg-main .lc-editor-textarea', '# Created\n\nSmoke item.');
    await page.click('#pg-main [data-save]');
    await expect(page.locator('#pg-main .lc-doc-bar h1')).toHaveText('Visual Created Note');

    // Soft-delete -> Undo -> Soft-delete again (zero native browser dialogs)
    await page.click('#pg-doc-more');
    await page.locator('.lc-menu button', { hasText: 'Move to Trash' }).click();
    await expect(page.locator('.lc-item-row', { hasText: 'Visual Created Note' })).toHaveCount(0);
    await page.locator('#lc-toasts .lc-toast', { hasText: 'Visual Created Note' }).locator('button', { hasText: 'Undo' }).click();
    await expect(page.locator('.lc-item-row', { hasText: 'Visual Created Note' })).toHaveCount(1);

    await page.click('#pg-doc-more');
    await page.locator('.lc-menu button', { hasText: 'Move to Trash' }).click();
    await expect(page.locator('.lc-item-row', { hasText: 'Visual Created Note' })).toHaveCount(0);
    await assertLayoutHealth(page);
    errors.assertClean();
  });
});
