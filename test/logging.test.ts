import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LibreCollabKernel } from '../src/kernel/host.js';
import { createKernelHttpApp } from '../src/kernel/http.js';

async function makeTempKernel() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-log-test-'));
  const stdlibDir = path.join(tmp, 'stdlib');
  const dataDir = path.join(tmp, 'data');
  const publicDir = path.join(tmp, 'public');
  const marketplacePath = path.join(tmp, 'catalog.json');
  await fs.mkdir(stdlibDir, { recursive: true });
  await fs.mkdir(publicDir, { recursive: true });
  await fs.writeFile(marketplacePath, '[]', 'utf8');
  const kernel = new LibreCollabKernel({ dataDir, stdlibDir, marketplacePath });
  await kernel.start();
  const app = createKernelHttpApp(kernel, publicDir);
  return { kernel, app, cleanup: async () => { await kernel.stop(); await fs.rm(tmp, { recursive: true, force: true }); } };
}

test('structured logging, X-Request-Id, client log ingestion, and filtering', async () => {
  const { kernel, app, cleanup } = await makeTempKernel();
  try {
    // Response includes X-Request-Id
    const healthRes = await app.request('/api/kernel/health');
    assert.equal(healthRes.status, 200);
    const reqId = healthRes.headers.get('X-Request-Id');
    assert.ok(reqId && reqId.length >= 6, 'expected X-Request-Id header');

    // Client error ingestion records into kernel ring buffer
    const clientRes = await app.request('/api/kernel/logs/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: 'error',
        pluginId: 'plugin-pages',
        message: 'Boom in duplicate handler',
        requestId: 'req-abc123',
        stack: 'Error: Boom\n  at duplicateItem',
      }),
    });
    assert.equal(clientRes.status, 200);

    // Filter by source=client and level=error
    const logsRes = await app.request('/api/kernel/logs?source=client&level=error&q=duplicate');
    assert.equal(logsRes.status, 200);
    const logsJson = await logsRes.json() as { logs: Array<{ message: string; requestId?: string; source?: string }> };
    assert.equal(logsJson.logs.length, 1);
    assert.equal(logsJson.logs[0].source, 'client');
    assert.equal(logsJson.logs[0].requestId, 'req-abc123');
    assert.match(logsJson.logs[0].message, /Boom in duplicate handler/);

    // 4xx requests are automatically logged as http warnings
    const missRes = await app.request('/api/kernel/plugins/does-not-exist');
    assert.equal(missRes.status, 404);
    const httpLogs = kernel.getLogs(50, { source: 'http', level: 'warn' });
    assert.ok(httpLogs.some((l) => l.status === 404 && l.url === '/api/kernel/plugins/does-not-exist'));
  } finally {
    await cleanup();
  }
});
