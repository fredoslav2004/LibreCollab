import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { assertLayoutHealth, attachErrorWatchers } from './helpers.js';

const LIVE_URL = process.env.LIVE_URL || 'https://collab.eduardfekete.com';
const OUT_DIR = path.resolve(process.cwd(), 'test-results', 'live');

function loadLiveCreds(): { email: string; password: string } {
  if (process.env.LIVE_EMAIL && process.env.LIVE_PASSWORD) {
    return { email: process.env.LIVE_EMAIL, password: process.env.LIVE_PASSWORD };
  }
  const raw = execFileSync('ssh', ['-o', 'BatchMode=yes', 'eduardfekete.com', 'cat /opt/librecollab/.env'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let email = '';
  let password = '';
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (k === 'ADMIN_EMAIL') email = v;
    if (k === 'ADMIN_PASSWORD') password = v;
  }
  if (!email || !password) throw new Error('Could not resolve LIVE_EMAIL/LIVE_PASSWORD or prod .env credentials');
  return { email, password };
}

test.describe('Live production read-only smoke suite', () => {
  test.beforeAll(async () => {
    await fs.mkdir(OUT_DIR, { recursive: true });
  });

  test('Capture & verify unauthenticated, authenticated, responsive, and logout flows', async ({ browser }) => {
    const creds = loadLiveCreds();

    // 1. Unauthenticated desktop light/dark & mobile light/dark
    for (const cfg of [
      { file: '01-unauth-desktop-light.png', width: 1440, height: 900, scheme: 'light' as const },
      { file: '02-unauth-desktop-dark.png', width: 1440, height: 900, scheme: 'dark' as const },
      { file: '03-unauth-mobile-light.png', width: 390, height: 844, scheme: 'light' as const },
      { file: '04-unauth-mobile-dark.png', width: 390, height: 844, scheme: 'dark' as const },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: cfg.width, height: cfg.height }, colorScheme: cfg.scheme });
      const page = await ctx.newPage();
      try {
        const errors = attachErrorWatchers(page);
        await page.goto(LIVE_URL, { waitUntil: 'networkidle' });
        await page.waitForSelector('#lc-auth-form');
        await expect(page.locator('#lc-app')).toBeHidden();
        await assertLayoutHealth(page, { checkAuthInViewport: true });
        await page.screenshot({ path: path.join(OUT_DIR, cfg.file), fullPage: true });
        errors.assertClean();
      } finally {
        await ctx.close();
      }
    }

    // 2. Authenticated desktop flow (read-only + open/cancel dialog + logout 4s SSE check)
    const deskCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const page = await deskCtx.newPage();
    try {
      const errors = attachErrorWatchers(page);
      await page.goto(LIVE_URL, { waitUntil: 'networkidle' });
      await page.waitForSelector('#lc-auth-form');
      await page.fill('#lc-auth-form input[name="email"]', creds.email);
      await page.fill('#lc-auth-form input[name="password"]', creds.password);
      await page.click('#lc-auth-form button[type="submit"]');
      await page.waitForSelector('#lc-nav .lc-nav-item');

      await expect(page.locator('#lc-auth')).toBeHidden();
      await expect(page.locator('#lc-auth')).toBeEmpty();

      // Pages Welcome light & dark
      await page.locator('#lc-nav .lc-nav-item[data-nav="pages"]').click();
      await page.waitForSelector('.lc-item-row');
      const welcomeRow = page.locator('.lc-item-row', { hasText: 'Welcome' }).first();
      if (await welcomeRow.count()) await welcomeRow.click();
      await expect(page.locator('#pg-content-area .lc-diagram svg').first()).toBeVisible({ timeout: 15_000 });
      await assertLayoutHealth(page);
      await page.screenshot({ path: path.join(OUT_DIR, '05-pages-welcome-light.png'), fullPage: true });

      await page.click('#lc-theme-btn');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await page.waitForTimeout(400);
      await assertLayoutHealth(page);
      await page.screenshot({ path: path.join(OUT_DIR, '06-pages-welcome-dark.png'), fullPage: true });
      await page.click('#lc-theme-btn'); // back to light

      // ADR-0001 if present
      const adrRow = page.locator('.lc-item-row', { hasText: 'ADR-0001' }).first();
      if (await adrRow.count()) {
        await adrRow.click();
        await page.waitForTimeout(200);
        await assertLayoutHealth(page);
        await page.screenshot({ path: path.join(OUT_DIR, '07-pages-adr-0001-light.png'), fullPage: true });
      }

      // Marketplace all 5 tabs + editor modal open/close
      await page.locator('#lc-nav .lc-nav-item[data-nav="marketplace"]').click();
      await page.waitForSelector('.lc-tab[data-tab="installed"]');
      for (const tab of ['installed', 'marketplace', 'capabilities', 'graph', 'logs'] as const) {
        await page.click(`.lc-tab[data-tab="${tab}"]`);
        await page.waitForTimeout(250);
        await assertLayoutHealth(page);
        await page.screenshot({ path: path.join(OUT_DIR, `08-marketplace-${tab}-light.png`), fullPage: true });
      }
      await page.click('#mp-create-btn');
      await expect(page.locator('#mp-editor-dialog')).toBeVisible();
      await assertLayoutHealth(page);
      await page.screenshot({ path: path.join(OUT_DIR, '09-marketplace-editor-dialog.png') });
      await page.click('#mp-ed-cancel');
      await expect(page.locator('#mp-editor-dialog')).toBeHidden();

      // MCP light & dark
      await page.locator('#lc-nav .lc-nav-item[data-nav="mcp"]').click();
      await page.waitForSelector('#mcp-copy');
      await expect(page.locator('#lc-main')).toContainText('Access & Tokens');
      await assertLayoutHealth(page);
      await page.screenshot({ path: path.join(OUT_DIR, '10-mcp-light.png'), fullPage: true });
      await page.click('#lc-theme-btn');
      await page.waitForTimeout(200);
      await assertLayoutHealth(page);
      await page.screenshot({ path: path.join(OUT_DIR, '11-mcp-dark.png'), fullPage: true });
      await page.click('#lc-theme-btn');

      // Access light & dark
      await page.locator('#lc-nav .lc-nav-item[data-nav="access"]').click();
      await page.waitForSelector('#ac-tok-form');
      await assertLayoutHealth(page);
      await page.screenshot({ path: path.join(OUT_DIR, '12-access-light.png'), fullPage: true });
      await page.click('#lc-theme-btn');
      await page.waitForTimeout(200);
      await assertLayoutHealth(page);
      await page.screenshot({ path: path.join(OUT_DIR, '13-access-dark.png'), fullPage: true });

      // Logout + 4s SSE clean check
      errors.reset();
      await page.click('#lc-logout-btn');
      await page.waitForSelector('#lc-auth-form');
      await expect(page.locator('#lc-app')).toBeHidden();
      await page.waitForTimeout(4000);
      errors.assertClean();
      await page.screenshot({ path: path.join(OUT_DIR, '14-after-logout.png'), fullPage: true });
    } finally {
      await deskCtx.close();
    }

    // 3. Authenticated mobile 390x844
    const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    const mob = await mobCtx.newPage();
    try {
      const errors = attachErrorWatchers(mob);
      await mob.goto(LIVE_URL, { waitUntil: 'networkidle' });
      await mob.waitForSelector('#lc-auth-form');
      await mob.fill('#lc-auth-form input[name="email"]', creds.email);
      await mob.fill('#lc-auth-form input[name="password"]', creds.password);
      await mob.click('#lc-auth-form button[type="submit"]');
      await mob.waitForSelector('#lc-nav .lc-nav-item');

      await mob.locator('#lc-nav .lc-nav-item[data-nav="marketplace"]').click();
      await mob.waitForSelector('#mp-body table');
      await assertLayoutHealth(mob);
      await mob.screenshot({ path: path.join(OUT_DIR, '15-mobile-marketplace-installed.png'), fullPage: true });

      await mob.locator('#lc-nav .lc-nav-item[data-nav="access"]').click();
      await mob.waitForSelector('#ac-tok-form');
      await assertLayoutHealth(mob);
      await mob.screenshot({ path: path.join(OUT_DIR, '16-mobile-access.png'), fullPage: true });

      await mob.click('#lc-logout-btn');
      await mob.waitForSelector('#lc-auth-form');
      errors.assertClean();
    } finally {
      await mobCtx.close();
    }
  });
});
