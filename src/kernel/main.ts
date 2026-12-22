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
const app = createKernelHttpApp(kernel, publicDir);

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`LibreCollab kernel listening on http://${info.address}:${info.port} (public: ${publicUrl})`);
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}, shutting down...`);
  server.close();
  await kernel.stop();
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
