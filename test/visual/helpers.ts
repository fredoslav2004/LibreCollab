import { expect, type Page } from '@playwright/test';

export interface Watcher {
  assertClean: (opts?: { allowStatuses?: RegExp[]; allowConsole?: RegExp[] }) => void;
  reset: () => void;
}

export function attachErrorWatchers(page: Page): Watcher {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      badResponses.push(`${res.status()} ${res.url()}`);
    }
  });

  return {
    reset() {
      consoleErrors.length = 0;
      pageErrors.length = 0;
      badResponses.length = 0;
    },
    assertClean(opts = {}) {
      const allowStatuses = opts.allowStatuses ?? [];
      const allowConsole = opts.allowConsole ?? [];
      const unexpectedConsole = consoleErrors.filter((m) => !allowConsole.some((re) => re.test(m)));
      const unexpectedRes = badResponses.filter((m) => !allowStatuses.some((re) => re.test(m)));
      expect(pageErrors, `Unexpected page errors: ${pageErrors.join('\n')}`).toEqual([]);
      expect(unexpectedConsole, `Unexpected console errors: ${unexpectedConsole.join('\n')}`).toEqual([]);
      expect(unexpectedRes, `Unexpected HTTP >=400 responses: ${unexpectedRes.join('\n')}`).toEqual([]);
    },
  };
}

export async function assertLayoutHealth(page: Page, opts: { checkAuthInViewport?: boolean; checkContrast?: boolean } = {}) {
  const result = await page.evaluate((options) => {
    const hiddenVisible: string[] = [];
    for (const el of document.querySelectorAll('[hidden]')) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.display !== 'none' || r.width > 0 || r.height > 0) {
        hiddenVisible.push(`${el.tagName}#${el.id}.${el.className} display=${cs.display} ${r.width}x${r.height}`);
      }
    }

    const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;

    const tableOverflows: string[] = [];
    for (const wrap of document.querySelectorAll('.lc-table-wrap')) {
      if ((wrap as HTMLElement).offsetParent === null) continue;
      const diff = wrap.scrollWidth - wrap.clientWidth;
      if (diff > 1) {
        const label = wrap.getAttribute('aria-label') || 'table';
        tableOverflows.push(`${label}: +${diff}px (scroll=${wrap.scrollWidth} client=${wrap.clientWidth})`);
      }
    }

    const brokenImages: string[] = [];
    for (const img of document.querySelectorAll('img')) {
      if (img.offsetParent === null) continue;
      if (!img.complete || img.naturalWidth === 0) brokenImages.push(img.getAttribute('src') || 'img');
    }

    let authOutOfViewport: string | null = null;
    if (options.checkAuthInViewport) {
      const card = document.querySelector('.lc-auth-card');
      if (!card) {
        authOutOfViewport = 'Missing .lc-auth-card';
      } else {
        const r = card.getBoundingClientRect();
        if (r.top < -1 || r.bottom > window.innerHeight + 1 || r.left < -1 || r.right > window.innerWidth + 1) {
          authOutOfViewport = `Auth card out of viewport: top=${Math.round(r.top)} bottom=${Math.round(r.bottom)} left=${Math.round(r.left)} right=${Math.round(r.right)} vh=${window.innerHeight} vw=${window.innerWidth}`;
        }
      }
    }

    // Simple WCAG relative luminance contrast check for visible text controls
    const contrastFailures: string[] = [];
    if (options.checkContrast !== false) {
      const parseRgb = (str: string): [number, number, number, number] | null => {
        const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (!m) return null;
        return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      };
      const lum = ([r, g, b]: [number, number, number]) => {
        const lin = [r, g, b].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
      };
      const effectiveBg = (el: Element): [number, number, number] => {
        let cur: Element | null = el;
        while (cur) {
          const bg = parseRgb(getComputedStyle(cur).backgroundColor);
          if (bg && bg[3] > 0.8) return [bg[0], bg[1], bg[2]];
          cur = cur.parentElement;
        }
        return [255, 255, 255];
      };
      const ratio = (a: [number, number, number], b: [number, number, number]) => {
        const la = lum(a);
        const lb = lum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
      };

      const targets = document.querySelectorAll('h1, h2, .lc-nav-item, .lc-btn-primary, .lc-muted, .lc-tab[aria-selected="true"]');
      for (const el of targets) {
        if ((el as HTMLElement).offsetParent === null) continue;
        if (!el.textContent?.trim()) continue;
        const fg = parseRgb(getComputedStyle(el).color);
        if (!fg) continue;
        const bg = effectiveBg(el);
        const cr = ratio([fg[0], fg[1], fg[2]], bg);
        if (cr < 4.5) {
          contrastFailures.push(`${el.tagName}.${el.className} "${el.textContent.trim().slice(0, 24)}" contrast=${cr.toFixed(2)}:1`);
        }
      }
    }

    // Check stylesheets loaded
    const hasShellCss = [...document.styleSheets].some((s) => s.href?.includes('/shell.css'));

    return { hiddenVisible, overflowX, tableOverflows, brokenImages, authOutOfViewport, contrastFailures, hasShellCss };
  }, opts);

  expect(result.hasShellCss, 'shell.css stylesheet must be loaded').toBe(true);
  expect(result.hiddenVisible, `Hidden elements rendered visible:\n${result.hiddenVisible.join('\n')}`).toEqual([]);
  expect(result.overflowX, `Horizontal overflow detected: +${result.overflowX}px`).toBeLessThanOrEqual(1);
  expect(result.tableOverflows, `Table container horizontal overflow:\n${result.tableOverflows.join('\n')}`).toEqual([]);
  expect(result.brokenImages, `Broken images: ${result.brokenImages.join(', ')}`).toEqual([]);
  expect(result.authOutOfViewport, result.authOutOfViewport ?? '').toBeNull();
  expect(result.contrastFailures, `WCAG AA contrast failures:\n${result.contrastFailures.join('\n')}`).toEqual([]);
}

export async function loginAs(page: Page, email = 'owner@librecollab.test', password = 'Password123!') {
  await page.goto('/');
  await page.waitForSelector('#lc-auth-form');
  await page.fill('#lc-auth-form input[name="email"]', email);
  await page.fill('#lc-auth-form input[name="password"]', password);
  await page.click('#lc-auth-form button[type="submit"]');
  await page.waitForSelector('#lc-nav .lc-nav-item');
}

export async function resetHarness(page: Page) {
  await page.request.post('/__test/reset');
}
