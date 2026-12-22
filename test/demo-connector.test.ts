import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoAppServer, createDemoAppState, signWebhook } from '../demo-app/server.mjs';
import { verifySignature } from '../plugins/connector-demo-app/server.ts';

test('demo-app REST API and HMAC webhook signatures work end to end', async () => {
  const state = createDemoAppState();
  const server = createDemoAppServer(state);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const health = await fetch(`${base}/api/health`).then((r) => r.json() as any);
    assert.equal(health.ok, true);

    const overview = await fetch(`${base}/api/overview`).then((r) => r.json() as any);
    assert.ok(Array.isArray(overview.tasks) && overview.tasks.length >= 1);
    assert.ok(Array.isArray(overview.flags) && overview.flags.length >= 1);

    const flagId = overview.flags[0].id;
    const before = overview.flags[0].enabled;
    const toggled = await fetch(`${base}/api/flags/${encodeURIComponent(flagId)}/toggle`, { method: 'POST' }).then((r) => r.json() as any);
    assert.equal(toggled.flag.enabled, !before);

    // Signature verification matches between demo-app and connector plugin
    const payload = JSON.stringify({ event: 'task.created', data: { id: 't-1' } });
    const sig = signWebhook(payload, 'test-secret');
    assert.equal(verifySignature(payload, sig, 'test-secret'), true);
    assert.equal(verifySignature(payload, sig, 'wrong-secret'), false);
    assert.equal(verifySignature(payload, 'sha256=bad', 'test-secret'), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
