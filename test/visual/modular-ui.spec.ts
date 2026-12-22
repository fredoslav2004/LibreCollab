import { expect, test, type Page } from '@playwright/test';
import { assertLayoutHealth, attachErrorWatchers, loginAs, resetHarness } from './helpers.js';

async function createItem(
  page: Page,
  payload: {
    space: string;
    slug?: string;
    title: string;
    mediaType: string;
    bodyText: string;
    metadata?: Record<string, unknown>;
  },
) {
  const res = await page.request.post('/api/content', { data: payload });
  expect(res.ok(), `Failed creating "${payload.title}": ${res.status()}`).toBe(true);
  const body = await res.json();
  return body.item as { id: string; space: string; slug: string; title: string };
}

async function seedModularDemoItems(page: Page) {
  const hub = await createItem(page, {
    space: 'architecture',
    slug: 'nested-hub',
    title: 'Modular UI Hub',
    mediaType: 'text/markdown',
    metadata: { icon: '🏛️', cover: 'ocean', order: 1 },
    bodyText: [
      '# Modular UI Architecture',
      '',
      'Overview of standalone `ui.shell` plugins.',
      '',
      '## Isolation Contract',
      '',
      'Only one shell mounts into `#lc-ui-root`.',
      '',
      '## Safety Watchdog',
      '',
      'The Shadow DOM watchdog guarantees revert access.',
      '',
      '### Lease TTL',
      '',
      'Previews default to 15 seconds and persist across restarts.',
    ].join('\n'),
  });

  await createItem(page, {
    space: 'architecture',
    slug: 'nested-child',
    title: 'Watchdog Spec',
    mediaType: 'text/markdown',
    metadata: { parentId: hub.id, icon: '⏱️', order: 1 },
    bodyText: '# Watchdog Spec\n\nAuto-reverts if unconfirmed before expiry.',
  });

  await createItem(page, {
    space: 'html-lab',
    slug: 'interactive-counter',
    title: 'Interactive Counter App',
    mediaType: 'text/html',
    metadata: { icon: '🧪', cover: 'slate' },
    bodyText: `<!doctype html>
<html>
<head><meta charset="utf-8" /><style>
  body { margin: 0; padding: 20px; font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; }
  button { padding: 8px 14px; border-radius: 6px; border: 1px solid #38bdf8; background: #0284c7; color: #fff; font-weight: 600; cursor: pointer; }
  #out { margin-top: 12px; font-family: ui-monospace, monospace; font-size: 13px; color: #bae6fd; }
</style></head>
<body>
  <h2 style="margin:0 0 10px">Sandboxed Counter</h2>
  <button id="inc">Increment</button>
  <span id="val" style="margin-left:12px;font-weight:700">0</span>
  <div id="out">parent-access: checking...</div>
  <script>
    let n = 0;
    document.getElementById('inc').addEventListener('click', () => {
      n += 1;
      document.getElementById('val').textContent = String(n);
    });
    let blocked = false;
    try {
      void window.parent.document.cookie;
    } catch {
      blocked = true;
    }
    document.getElementById('out').textContent = blocked ? 'parent-access: blocked' : 'parent-access: ALLOWED';
  </script>
</body>
</html>`,
  });

  await createItem(page, {
    space: 'media',
    slug: 'demo-video',
    title: 'Kernel Demo Video',
    mediaType: 'text/vnd.librecollab.media+json',
    metadata: { icon: '🎬' },
    bodyText: JSON.stringify(
      {
        title: 'LibreCollab Motion Test',
        caption: 'Self-hosted H.264 MP4 with HTTP Range streaming',
        items: [
          {
            kind: 'video',
            src: '/assets/plugins/renderer-media/files/demo.mp4',
            poster: '/assets/plugins/renderer-media/files/demo-poster.png',
            title: 'Motion Frame Test (24fps)',
            caption: 'Served from /assets/plugins/renderer-media/files/demo.mp4',
          },
        ],
      },
      null,
      2,
    ),
  });

  await createItem(page, {
    space: 'data',
    slug: 'capability-metrics',
    title: 'Capability Metrics CSV',
    mediaType: 'text/csv',
    metadata: { icon: '📊' },
    bodyText: [
      'Module,Category,SizeKB,Status',
      'ui-classic,ui,12,active',
      'ui-puml-plain,ui,41,active',
      'ui-notion,ui,48,active',
      'renderer-html,renderer,5,active',
      'renderer-media,renderer,7,active',
      'renderer-csv,renderer,8,active',
    ].join('\n'),
  });

  return { hub };
}

test.describe('Modular UI Shells & New Renderers', () => {
  test.beforeEach(async ({ page }) => {
    await resetHarness(page);
  });

  test('HTML sandbox isolation, Media Range video player, and CSV sort/filter in ui-classic', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await loginAs(page);
    await seedModularDemoItems(page);
    await page.reload();
    await page.waitForSelector('.lc-item-row');

    // 1. HTML sandbox isolation
    await page.locator('.lc-item-row', { hasText: 'Interactive Counter App' }).click();
    const frameEl = page.locator('#pg-content-area iframe.lc-sandbox-frame');
    await expect(frameEl).toBeVisible();
    const sandboxAttr = await frameEl.getAttribute('sandbox');
    expect(sandboxAttr).toBe('allow-scripts');
    expect(sandboxAttr).not.toContain('allow-same-origin');

    const fl = page.frameLocator('#pg-content-area iframe.lc-sandbox-frame');
    await expect(fl.locator('#out')).toHaveText('parent-access: blocked');
    await fl.locator('#inc').click();
    await expect(fl.locator('#val')).toHaveText('1');
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('renderer-html-sandbox-classic.png', { fullPage: true });

    // 2. Media video player + HTTP 206 Range check
    const rangeRes = await page.request.get('/assets/plugins/renderer-media/files/demo.mp4', {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(rangeRes.status()).toBe(206);
    expect(rangeRes.headers()['accept-ranges']).toBe('bytes');
    expect(rangeRes.headers()['content-range']).toMatch(/^bytes 0-1023\//);

    await page.locator('.lc-item-row', { hasText: 'Kernel Demo Video' }).click();
    const video = page.locator('#pg-content-area video');
    await expect(video).toBeVisible();
    await expect
      .poll(async () => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('renderer-media-video-classic.png', { fullPage: true });

    // 3. CSV filter + numeric sort
    await page.locator('.lc-item-row', { hasText: 'Capability Metrics CSV' }).click();
    await expect(page.locator('#pg-content-area .lc-csv-sort').first()).toBeVisible();
    await page.locator('#pg-content-area .lc-csv-sort', { hasText: 'SizeKB' }).click();
    await expect(page.locator('#pg-content-area table tbody tr').first()).toContainText('renderer-html');
    await page.locator('#pg-content-area [data-act="filter"]').fill('ui-');
    await expect(page.locator('#pg-content-area table tbody tr')).toHaveCount(3);
    await assertLayoutHealth(page);
    await expect(page).toHaveScreenshot('renderer-csv-classic.png', { fullPage: true });

    errors.assertClean();
  });

  test('Switch UI -> PUML Plain with Shadow DOM watchdog bar, monochrome Mermaid, light/dark, and mobile', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const page = await ctx.newPage();
    try {
      const errors = attachErrorWatchers(page);
      await loginAs(page);
      await page.waitForSelector('#lc-ui-switcher');

      // Preview ui-puml-plain via switcher -> Shadow DOM watchdog bar appears
      await page.selectOption('#lc-ui-switcher', 'ui-puml-plain');
      await page.waitForSelector('#pp-app');
      await expect(page.locator('html')).toHaveAttribute('data-lc-ui', 'ui-puml-plain');

      const wdBar = page.locator('#lc-watchdog-host >> #wd-bar');
      await expect(wdBar).toBeVisible();
      await expect(page.locator('#lc-watchdog-host >> #wd-keep')).toBeVisible();
      await expect(page.locator('#lc-watchdog-host >> #wd-revert')).toBeVisible();

      // Open Welcome (contains Mermaid diagram) and verify monochrome SVG rendering (no color fills)
      await page.locator('#pp-tree .pp-tree-row', { hasText: 'Welcome to LibreCollab' }).click();
      await expect(page.locator('#pp-doc-body .lc-diagram svg').first()).toBeVisible({ timeout: 10_000 });
      const nonMonoColors = await page.locator('#pp-doc-body .lc-diagram svg rect').evaluateAll((rects) => {
        const bad: string[] = [];
        for (const r of rects) {
          for (const prop of ['fill', 'stroke'] as const) {
            const val = getComputedStyle(r)[prop];
            const m = val.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
            if (!m) continue;
            const [cr, cg, cb, ca] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
            if (ca === 0) continue;
            if (Math.max(cr, cg, cb) - Math.min(cr, cg, cb) > 10) bad.push(`${prop}:${val}`);
          }
        }
        return bad;
      });
      expect(nonMonoColors, `Expected monochrome Mermaid SVG in ui-puml-plain, found: ${nonMonoColors.join(', ')}`).toEqual([]);
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('ui-puml-plain-watchdog-light.png', {
        fullPage: true,
        mask: [page.locator('#lc-watchdog-host >> .wd-count'), page.locator('#lc-watchdog-host >> .wd-fill')],
      });

      // Confirm UI so it doesn't time out during screenshots
      await page.locator('#lc-watchdog-host >> #wd-keep').click();
      await expect(wdBar).toBeHidden();

      // Toggle dark mode -> Mermaid re-renders white-on-black monochrome
      await page.click('#pp-theme-btn');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await page.waitForTimeout(400);
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('ui-puml-plain-dark.png', { fullPage: true });

      // Back to light & mobile drawer check
      await page.click('#pp-theme-btn');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
      await assertLayoutHealth(page);
      await page.click('#pp-toggle-rail');
      await expect(page.locator('#pp-app')).toHaveClass(/is-mobile-open/);
      await page.waitForTimeout(200);
      await page.screenshot({ path: 'test-results/ui-puml-plain-mobile-drawer.png' });
      await page.keyboard.press('Escape');
      await expect(page.locator('#pp-app')).not.toHaveClass(/is-mobile-open/);

      errors.assertClean();
    } finally {
      await ctx.close();
    }
  });

  test('Switch UI -> Notion Layout: nested tree, cover/icon, TOC, subpages, Quick Find, dark & mobile', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const page = await ctx.newPage();
    try {
      const errors = attachErrorWatchers(page);
      await loginAs(page);
      await seedModularDemoItems(page);
      await page.reload();
      await page.waitForSelector('#lc-ui-switcher');

      await page.selectOption('#lc-ui-switcher', 'ui-notion');
      await page.waitForSelector('#nt-app');
      await expect(page.locator('html')).toHaveAttribute('data-lc-ui', 'ui-notion');

      // Confirm via watchdog bar
      const wdBar = page.locator('#lc-watchdog-host >> #wd-bar');
      await expect(wdBar).toBeVisible();
      await page.locator('#lc-watchdog-host >> #wd-keep').click();
      await expect(wdBar).toBeHidden();

      // Open nested hub page and verify cover, floating TOC, and subpage card
      await page.locator('#nt-tree', { hasText: 'Modular UI Hub' }).locator('button', { hasText: 'Modular UI Hub' }).first().click();
      await expect(page.locator('#nt-main h1').first()).toContainText('Modular UI');
      await expect(page.locator('#nt-toc')).toBeVisible();
      await expect(page.locator('#nt-toc .nt-toc-item')).toHaveCount(4);
      await expect(page.locator('#nt-main .nt-subpages')).toContainText('Watchdog Spec');
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('ui-notion-hub-light.png', { fullPage: true });

      // Unified command palette (Ctrl+K)
      await page.keyboard.press('Control+k');
      await expect(page.locator('.lc-cmdk-dialog')).toBeVisible();
      await page.fill('.lc-cmdk-input', 'Watchdog');
      await expect(page.locator('.lc-cmdk-results')).toContainText('Watchdog Spec');
      await page.keyboard.press('Enter');
      await expect(page.locator('.lc-cmdk-dialog')).toBeHidden();
      await expect(page.locator('#nt-main')).toContainText('Watchdog Spec');

      // Dark mode
      await page.click('#nt-theme-btn');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await page.waitForTimeout(200);
      await assertLayoutHealth(page);
      await expect(page).toHaveScreenshot('ui-notion-dark.png', { fullPage: true });

      // Mobile view
      await page.click('#nt-theme-btn');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
      await assertLayoutHealth(page);

      errors.assertClean();
    } finally {
      await ctx.close();
    }
  });
});
