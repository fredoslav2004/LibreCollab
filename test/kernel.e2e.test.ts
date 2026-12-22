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
  return { manifest, server, client };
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
