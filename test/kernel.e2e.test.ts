import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LibreCollabKernel } from '../src/kernel/host.js';
import { createKernelHttpApp } from '../src/kernel/http.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

async function readPluginDir(dirName: string) {
  const dir = path.join(repoRoot, 'plugins', dirName);
  const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  const server = manifest.server ? await fs.readFile(path.join(dir, manifest.server), 'utf8') : undefined;
  const client = manifest.client ? await fs.readFile(path.join(dir, manifest.client), 'utf8') : undefined;
  const clientStyles = manifest.clientStyles
    ? await fs.readFile(path.join(dir, manifest.clientStyles), 'utf8')
    : undefined;
  return { manifest, server, client, clientStyles };
}

async function mcpCall(
  app: ReturnType<typeof createKernelHttpApp>,
  token: string,
  payload: Record<string, unknown>,
) {
  const res = await app.request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: JSON.parse(text) };
}

test('full kernel lifecycle: capability binding switch, cascading reload, rollback, and live MCP CRUD', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-e2e-'));
  const dataDir = path.join(tmp, 'data');
  const emptyStdlib = path.join(tmp, 'stdlib');
  const marketplacePath = path.join(repoRoot, 'marketplace', 'catalog.json');
  const compiledDir = path.join(repoRoot, '.lc-compiled-test');
  await fs.mkdir(emptyStdlib, { recursive: true });

  const kernel = new LibreCollabKernel({
    dataDir,
    stdlibDir: emptyStdlib,
    marketplacePath,
    compiledDir,
    publicUrl: 'http://localhost:3999',
  });

  try {
    await kernel.start();
    const app = createKernelHttpApp(kernel, path.join(repoRoot, 'dist', 'public'));

    // Health works without auth
    const healthRes = await app.request('http://localhost/api/kernel/health');
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.plugins.total, 0);

    // 1. Seed a mock protocol.identity plugin with bearer token auth
    const TEST_TOKEN = 'test-bearer-token-123456';
    await kernel.createPlugin({
      manifest: {
        id: 'mock-identity',
        name: 'Mock Identity',
        version: '1.0.0',
        description: 'In-memory test identity',
        category: 'protocol',
        provides: [{ capability: 'protocol.identity', version: '1.0.0' }],
        requires: [],
        optionalRequires: [],
        server: 'server.ts',
      },
      server: `
        const PRINCIPAL = {
          userId: 'u-1',
          email: 'owner@test.local',
          name: 'Test Owner',
          roles: ['owner'],
          permissions: ['*'],
          authType: 'bearer',
        };
        export function apply(_ctx: unknown, host: any) {
          const authenticate = async (req: Request) => {
            const h = req.headers.get('authorization');
            return h === 'Bearer ${TEST_TOKEN}' ? PRINCIPAL : null;
          };
          const hasPermission = (p: any, _perm: string) => Boolean(p);
          host.provide('protocol.identity', {
            authenticate,
            hasPermission,
            isSetupNeeded: async () => false,
          });
          host.setAuthGuard({ authenticate, hasPermission, isSetupNeeded: async () => false });
        }
      `,
    });

    // Unauthenticated access to kernel admin endpoint must return 401
    const unauth = await app.request('http://localhost/api/kernel/plugins');
    assert.equal(unauth.status, 401);

    // 2. Mount the REAL protocol-mcp plugin against mock identity
    const mcpFiles = await readPluginDir('protocol-mcp');
    const mcpRec = await kernel.createPlugin({
      manifest: mcpFiles.manifest,
      server: mcpFiles.server,
      client: mcpFiles.client,
    });
    assert.equal(mcpRec.status, 'active', `protocol-mcp failed: ${mcpRec.error}`);

    // 3. Test capability binding switch + cascading dependent reload
    const greetingV1 = await kernel.createPlugin({
      manifest: {
        id: 'greeter-v1',
        name: 'Greeter v1',
        version: '1.0.0',
        description: 'Provides greeting v1',
        category: 'custom',
        provides: [{ capability: 'test.greeter', version: '1.0.0' }],
        requires: [],
        optionalRequires: [],
        server: 'server.ts',
      },
      server: `
        export function apply(_ctx: unknown, host: any) {
          host.provide('test.greeter', { greet: (name: string) => 'v1:hello:' + name });
        }
      `,
    });
    assert.equal(greetingV1.status, 'active');

    const consumer = await kernel.createPlugin({
      manifest: {
        id: 'greeter-api',
        name: 'Greeter API',
        version: '1.0.0',
        description: 'Consumes test.greeter',
        category: 'custom',
        provides: [],
        requires: [{ capability: 'test.greeter', range: '*' }],
        optionalRequires: [],
        server: 'server.ts',
      },
      server: `
        let mountCount = (globalThis as any).__lcGreetMountCount || 0;
        export function apply(_ctx: unknown, host: any) {
          mountCount += 1;
          (globalThis as any).__lcGreetMountCount = mountCount;
          const g = host.require('test.greeter');
          host.route('GET', '/api/test/greet/:name', (c: any) =>
            c.json({ msg: g.greet(c.lcParams.name), mounts: mountCount }),
          );
        }
      `,
    });
    assert.equal(consumer.status, 'active');

    const r1 = await (await app.request('http://localhost/api/test/greet/world')).json();
    assert.equal(r1.msg, 'v1:hello:world');
    const initialMounts = r1.mounts;

    // Add higher semver provider -> auto-selected, cascading reload of greeter-api
    await kernel.createPlugin({
      manifest: {
        id: 'greeter-v2',
        name: 'Greeter v2',
        version: '2.0.0',
        description: 'Provides greeting v2',
        category: 'custom',
        provides: [{ capability: 'test.greeter', version: '2.0.0' }],
        requires: [],
        optionalRequires: [],
        server: 'server.ts',
      },
      server: `
        export function apply(_ctx: unknown, host: any) {
          host.provide('test.greeter', { greet: (name: string) => 'v2:hola:' + name });
        }
      `,
    });

    const rAutoV2 = await (await app.request('http://localhost/api/test/greet/world')).json();
    assert.equal(rAutoV2.msg, 'v2:hola:world');

    // Trigger explicit binding switch back to greeter-v1
    await kernel.setBinding('test.greeter', 'greeter-v1');
    const rBound = await (await app.request('http://localhost/api/test/greet/world')).json();
    assert.equal(rBound.msg, 'v1:hello:world');
    assert.ok(rBound.mounts > initialMounts, 'Expected cascading remount count to increase');

    // Update greeter-v1 -> cascading reload reflects updated service
    await kernel.updatePlugin('greeter-v1', {
      server: `
        export function apply(_ctx: unknown, host: any) {
          host.provide('test.greeter', { greet: (name: string) => 'v1-hot:hi:' + name });
        }
      `,
    });
    const rHot = await (await app.request('http://localhost/api/test/greet/dev')).json();
    assert.equal(rHot.msg, 'v1-hot:hi:dev');

    // Update greeter-v1 with broken syntax -> rollback keeps v1-hot working
    await assert.rejects(
      () => kernel.updatePlugin('greeter-v1', { server: 'export function apply( { nope' }),
      /compile error/,
    );
    const rAfterCompileErr = await (await app.request('http://localhost/api/test/greet/dev')).json();
    assert.equal(rAfterCompileErr.msg, 'v1-hot:hi:dev');

    // Update greeter-v1 with runtime throw -> rollback keeps v1-hot working
    await assert.rejects(
      () =>
        kernel.updatePlugin('greeter-v1', {
          server: `export function apply() { throw new Error('boom-init'); }`,
        }),
      /runtime error.*boom-init/,
    );
    const rAfterRuntimeErr = await (await app.request('http://localhost/api/test/greet/dev')).json();
    assert.equal(rAfterRuntimeErr.msg, 'v1-hot:hi:dev');

    // 4. Real MCP Streamable HTTP: initialize -> tools/list -> CRUD custom plugin -> resources
    const init = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'e2e-client', version: '1.0.0' },
      },
    });
    assert.equal(init.status, 200);
    assert.equal(init.json.result.serverInfo.name, 'librecollab');

    const toolsList = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    assert.equal(toolsList.status, 200);
    const toolNames = toolsList.json.result.tools.map((t: { name: string }) => t.name);
    for (const expected of ['kernel_status', 'plugin_create', 'plugin_update', 'plugin_delete']) {
      assert.ok(toolNames.includes(expected), `Missing MCP tool ${expected}`);
    }

    // Create custom plugin over MCP
    const createRes = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'plugin_create',
        arguments: {
          manifest: {
            id: 'mcp-echo',
            name: 'MCP Echo',
            version: '1.0.0',
            description: 'Created live via MCP',
            category: 'custom',
            provides: [],
            requires: [],
            optionalRequires: [{ capability: 'protocol.mcp', range: '*' }],
            server: 'server.ts',
          },
          server: `
            export function apply(_ctx: unknown, host: any) {
              host.route('GET', '/api/mcp-echo', (c: any) => c.json({ rev: 1 }));
              const mcp = host.get('protocol.mcp');
              if (mcp) {
                const off = mcp.registerTool({
                  name: 'echo_ping',
                  description: 'Returns pong rev 1',
                  inputSchema: { type: 'object', properties: {} },
                  pluginId: 'mcp-echo',
                  handler: () => ({ pong: 1 }),
                });
                host.effect(off);
              }
            }
          `,
        },
      },
    });
    assert.equal(createRes.json.result.isError, undefined);
    assert.deepEqual(await (await app.request('http://localhost/api/mcp-echo')).json(), { rev: 1 });

    // Invoke tool dynamically registered by the newly created plugin!
    const ping1 = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'echo_ping', arguments: {} },
    });
    assert.deepEqual(JSON.parse(ping1.json.result.content[0].text), { pong: 1 });

    // Update custom plugin over MCP
    const updRes = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'plugin_update',
        arguments: {
          id: 'mcp-echo',
          server: `
            export function apply(_ctx: unknown, host: any) {
              host.route('GET', '/api/mcp-echo', (c: any) => c.json({ rev: 2 }));
              const mcp = host.get('protocol.mcp');
              if (mcp) {
                const off = mcp.registerTool({
                  name: 'echo_ping',
                  description: 'Returns pong rev 2',
                  inputSchema: { type: 'object', properties: {} },
                  pluginId: 'mcp-echo',
                  handler: () => ({ pong: 2 }),
                });
                host.effect(off);
              }
            }
          `,
        },
      },
    });
    assert.equal(updRes.json.result.isError, undefined);
    assert.deepEqual(await (await app.request('http://localhost/api/mcp-echo')).json(), { rev: 2 });

    const ping2 = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'echo_ping', arguments: {} },
    });
    assert.deepEqual(JSON.parse(ping2.json.result.content[0].text), { pong: 2 });

    // Delete custom plugin over MCP -> route & tool removed
    const delRes = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'plugin_delete', arguments: { id: 'mcp-echo' } },
    });
    assert.equal(delRes.json.result.isError, undefined);
    assert.equal((await app.request('http://localhost/api/mcp-echo')).status, 404);

    // Resources list & read
    const resList = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 8,
      method: 'resources/list',
    });
    assert.ok(resList.json.result.resources.some((r: { uri: string }) => r.uri === 'librecollab://plugins'));
    const resRead = await mcpCall(app, TEST_TOKEN, {
      jsonrpc: '2.0',
      id: 9,
      method: 'resources/read',
      params: { uri: 'librecollab://plugins' },
    });
    assert.ok(resRead.json.result.contents[0].text.includes('protocol-mcp'));

    // Unauthorized MCP request returns 401
    const unauthMcp = await app.request('http://localhost/mcp', { method: 'POST' });
    assert.equal(unauthMcp.status, 401);
  } finally {
    await kernel.stop();
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(compiledDir, { recursive: true, force: true });
  }
});

test('modular ui.shell confirm-or-revert lease, bootstrap filtering, restart recovery, and HTTP Range streaming', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-e2e-ui-'));
  const dataDir = path.join(tmp, 'data');
  const emptyStdlib = path.join(tmp, 'stdlib');
  const marketplacePath = path.join(repoRoot, 'marketplace', 'catalog.json');
  const compiledDir = path.join(repoRoot, '.lc-compiled-test-ui');
  await fs.mkdir(emptyStdlib, { recursive: true });

  const makeKernel = () =>
    new LibreCollabKernel({
      dataDir,
      stdlibDir: emptyStdlib,
      marketplacePath,
      compiledDir,
      publicUrl: 'http://localhost:3998',
    });

  let kernel = makeKernel();
  try {
    await kernel.start();
    let app = createKernelHttpApp(kernel, path.join(repoRoot, 'dist', 'public'));

    // Mount all three UI shells + protocol-renderer + renderer-media (with binary files)
    for (const id of ['ui-classic', 'ui-puml-plain', 'ui-notion', 'protocol-renderer', 'renderer-media']) {
      const files = await readPluginDir(id);
      const rec = await kernel.createPlugin({
        manifest: files.manifest,
        server: files.server,
        client: files.client,
        clientStyles: files.clientStyles,
      });
      assert.equal(rec.status, 'active', `${id} failed: ${rec.error}`);
    }
    await fs.cp(
      path.join(repoRoot, 'plugins', 'renderer-media', 'files'),
      path.join(kernel.registry.pluginDir('renderer-media'), 'files'),
      { recursive: true },
    );

    // 1. Default shell is ui-classic (semver tie-breaker: id ascending)
    const boot1 = await (await app.request('http://localhost/api/kernel/bootstrap')).json();
    assert.equal(boot1.uiShell.id, 'ui-classic');
    assert.equal(boot1.uiModules.length, 3);
    assert.equal(boot1.uiTrial, null);
    const uiInClient = boot1.clientPlugins.filter((p: { provides: string[] }) => p.provides.includes('ui.shell'));
    assert.deepEqual(
      uiInClient.map((p: { id: string }) => p.id),
      ['ui-classic'],
      'Bootstrap must only expose the active ui.shell plugin in clientPlugins',
    );

    // 2. GET /api/kernel/ui lists all 3 modules
    const uiList = await (await app.request('http://localhost/api/kernel/ui')).json();
    assert.equal(uiList.activePluginId, 'ui-classic');
    assert.equal(uiList.uiModules.length, 3);

    // 3. Preview ui-puml-plain
    const p1Res = await app.request('http://localhost/api/kernel/ui/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pluginId: 'ui-puml-plain', ttlSeconds: 15 }),
    });
    assert.equal(p1Res.status, 200);
    const p1 = await p1Res.json();
    assert.equal(p1.activePluginId, 'ui-puml-plain');
    assert.equal(p1.trial.previousPluginId, null);

    // 4. Chained preview to ui-notion preserves original previousPluginId (null -> auto ui-classic)
    const p2Res = await app.request('http://localhost/api/kernel/ui/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pluginId: 'ui-notion', ttlSeconds: 15 }),
    });
    assert.equal(p2Res.status, 200);
    const p2 = await p2Res.json();
    assert.equal(p2.activePluginId, 'ui-notion');
    assert.equal(p2.trial.previousPluginId, null);

    // 5. Revert returns to ui-classic
    const rev = await (await app.request('http://localhost/api/kernel/ui/revert', { method: 'POST' })).json();
    assert.equal(rev.activePluginId, 'ui-classic');
    assert.equal(rev.trial, null);

    // 6. Explicitly bind ui-classic, preview ui-notion, confirm -> persisted & clears pendingUiRevert
    await kernel.setBinding('ui.shell', 'ui-classic');
    const p3 = await (
      await app.request('http://localhost/api/kernel/ui/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pluginId: 'ui-notion', ttlSeconds: 15 }),
      })
    ).json();
    assert.equal(p3.activePluginId, 'ui-notion');
    assert.equal(p3.trial.previousPluginId, 'ui-classic');
    const conf = await (await app.request('http://localhost/api/kernel/ui/confirm', { method: 'POST' })).json();
    assert.equal(conf.activePluginId, 'ui-notion');
    assert.equal(kernel.registry.getPendingUiRevert(), null);

    // 7. Timeout auto-revert (TTL clamped to min 3s)
    const pTimeout = await (
      await app.request('http://localhost/api/kernel/ui/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pluginId: 'ui-puml-plain', ttlSeconds: 1 }),
      })
    ).json();
    assert.equal(pTimeout.trial.ttlSeconds, 3);
    assert.equal(pTimeout.activePluginId, 'ui-puml-plain');
    await new Promise((r) => setTimeout(r, 3600));
    assert.equal(kernel.getActiveUiShell()?.id, 'ui-notion');
    assert.equal(kernel.getUiTrial(), null);

    // 8. Restart auto-revert from persisted pendingUiRevert in state.json
    await kernel.previewUi('ui-puml-plain', 30);
    assert.equal(kernel.getActiveUiShell()?.id, 'ui-puml-plain');
    const rawState = JSON.parse(await fs.readFile(path.join(dataDir, 'state.json'), 'utf8'));
    assert.equal(rawState.pendingUiRevert?.activePluginId, 'ui-puml-plain');
    assert.equal(rawState.pendingUiRevert?.previousPluginId, 'ui-notion');
    await kernel.stop();

    kernel = makeKernel();
    await kernel.start();
    app = createKernelHttpApp(kernel, path.join(repoRoot, 'dist', 'public'));
    assert.equal(kernel.getActiveUiShell()?.id, 'ui-notion', 'Kernel restart must auto-revert unconfirmed UI');
    assert.equal(kernel.registry.getPendingUiRevert(), null);

    // 9. HTTP Range streaming for demo.mp4 (200, 206, suffix 206, 416)
    const full = await app.request('http://localhost/assets/plugins/renderer-media/files/demo.mp4');
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'video/mp4');
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    const totalLen = Number(full.headers.get('content-length'));
    assert.ok(totalLen > 1024, `Expected real MP4 video, got ${totalLen} bytes`);

    const partial = await app.request('http://localhost/assets/plugins/renderer-media/files/demo.mp4', {
      headers: { Range: 'bytes=0-127' },
    });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), `bytes 0-127/${totalLen}`);
    assert.equal((await partial.arrayBuffer()).byteLength, 128);

    const suffix = await app.request('http://localhost/assets/plugins/renderer-media/files/demo.mp4', {
      headers: { Range: 'bytes=-32' },
    });
    assert.equal(suffix.status, 206);
    assert.equal(suffix.headers.get('content-range'), `bytes ${totalLen - 32}-${totalLen - 1}/${totalLen}`);
    assert.equal((await suffix.arrayBuffer()).byteLength, 32);

    const oob = await app.request('http://localhost/assets/plugins/renderer-media/files/demo.mp4', {
      headers: { Range: `bytes=${totalLen + 100}-${totalLen + 200}` },
    });
    assert.equal(oob.status, 416);
    assert.equal(oob.headers.get('content-range'), `bytes */${totalLen}`);

    // Security: plugin source files outside files/ must never be exposed
    const srcLeak = await app.request('http://localhost/assets/plugins/renderer-media/files/server.ts');
    assert.equal(srcLeak.status, 404);
    const traversal = await app.request('http://localhost/assets/plugins/renderer-media/files/%2e%2e%2fserver.ts');
    assert.ok(traversal.status === 400 || traversal.status === 404, `Unexpected traversal status: ${traversal.status}`);
    const traversalRaw = await app.request('http://localhost/assets/plugins/renderer-media/files/..%2fserver.ts');
    assert.ok(traversalRaw.status === 400 || traversalRaw.status === 404, `Unexpected traversal status: ${traversalRaw.status}`);
  } finally {
    await kernel.stop();
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(compiledDir, { recursive: true, force: true });
  }
});
