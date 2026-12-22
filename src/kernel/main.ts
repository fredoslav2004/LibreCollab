import path from 'node:path';
import { serve } from '@hono/node-server';
import { LibreCollabKernel } from './host.js';
import { createKernelHttpApp } from './http.js';

const port = Number(process.env.PORT ?? '3000');
const hostname = process.env.HOST ?? '0.0.0.0';
const rootDir = process.cwd();
const dataDir = process.env.DATA_DIR ?? path.join(rootDir, 'data');
const stdlibDir = process.env.STDLIB_DIR ?? path.join(rootDir, 'plugins');
const marketplacePath =
  process.env.MARKETPLACE_PATH ?? path.join(rootDir, 'marketplace', 'catalog.json');
const publicDir = path.join(import.meta.dirname, '..', 'public');
const publicUrl = process.env.PUBLIC_URL ?? `http://localhost:${port}`;

const kernel = new LibreCollabKernel({
  dataDir,
  stdlibDir,
  marketplacePath,
  publicUrl,
  env: process.env,
});

await kernel.start();

process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  kernel.logEvent({
    level: 'error',
    pluginId: 'kernel',
    source: 'server',
    message: `Unhandled promise rejection: ${err.message}`,
    stack: err.stack,
  });
});

process.on('uncaughtException', (err) => {
  kernel.logEvent({
    level: 'error',
    pluginId: 'kernel',
    source: 'server',
    message: `Uncaught exception: ${err.message}`,
    stack: err.stack,
  });
});

const app = createKernelHttpApp(kernel, publicDir);

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`LibreCollab kernel listening on http://${info.address}:${info.port} (public: ${publicUrl})`);
  if (process.env.AUTO_SEED_DEMO === 'true' || process.env.AUTO_SEED_DEMO === '1') {
    import('node:child_process')
      .then(({ spawn }) => {
        const seedPath = path.join(rootDir, 'scripts', 'seed-demo.mjs');
        kernel.logEvent({
          level: 'info',
          pluginId: 'kernel',
          source: 'server',
          message: `AUTO_SEED_DEMO enabled — launching ${seedPath}`,
        });
        const child = spawn(process.execPath, [seedPath], {
          stdio: 'inherit',
          env: {
            ...process.env,
            TARGET_URL: `http://127.0.0.1:${info.port}`,
            LC_URL: `http://127.0.0.1:${info.port}`,
            LC_TOKEN: process.env.BOOTSTRAP_API_TOKEN || process.env.LC_TOKEN || '',
            LC_EMAIL: process.env.ADMIN_EMAIL || process.env.LC_EMAIL || '',
            LC_PASSWORD: process.env.ADMIN_PASSWORD || process.env.LC_PASSWORD || '',
          },
        });
        child.on('exit', (code) => {
          kernel.logEvent({
            level: code === 0 ? 'info' : 'warn',
            pluginId: 'kernel',
            source: 'server',
            message: `AUTO_SEED_DEMO exited with code ${code ?? 'null'}`,
          });
        });
      })
      .catch((err) => {
        kernel.logEvent({
          level: 'error',
          pluginId: 'kernel',
          source: 'server',
          message: `Failed to launch AUTO_SEED_DEMO: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
  }
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}, shutting down...`);
  server.close();
  await kernel.stop();
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
