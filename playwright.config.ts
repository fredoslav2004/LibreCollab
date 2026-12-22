import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const chromePath = fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined;
const isLive = Boolean(process.env.LIVE_URL);

export default defineConfig({
  testDir: './test/visual',
  testIgnore: isLive ? undefined : ['**/live-smoke.spec.ts'],
  testMatch: isLive ? ['**/live-smoke.spec.ts'] : ['**/*.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      animations: 'disabled',
      maxDiffPixelRatio: 0.015,
    },
  },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.LIVE_URL || 'http://127.0.0.1:4173',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'UTC',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: chromePath ? { executablePath: chromePath } : undefined,
  },
  webServer: isLive
    ? undefined
    : {
        command: 'npx tsx test/visual/harness.ts',
        url: 'http://127.0.0.1:4173/api/kernel/health',
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      },
});
