import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildDependencyGraph,
  getTransitiveDependents,
  resolvePluginGraph,
  type GraphPluginInput,
} from '../src/kernel/graph.js';
import type { PluginManifest } from '../src/kernel/types.js';

function makePlugin(
  id: string,
  opts: {
    version?: string;
    provides?: Array<{ capability: string; version: string }>;
    requires?: Array<{ capability: string; range: string }>;
    optionalRequires?: Array<{ capability: string; range: string }>;
    enabled?: boolean;
  } = {},
): GraphPluginInput {
  const manifest: PluginManifest = {
    id,
    name: id,
    version: opts.version ?? '1.0.0',
    description: id,
    category: 'custom',
    provides: opts.provides ?? [],
    requires: opts.requires ?? [],
    optionalRequires: opts.optionalRequires ?? [],
  };
  return { id, manifest, enabled: opts.enabled ?? true };
}

test('selects highest matching semver and honors explicit bindings', () => {
  const plugins = [
    makePlugin('store-a', { provides: [{ capability: 'storage.kv', version: '1.2.0' }] }),
    makePlugin('store-b', { provides: [{ capability: 'storage.kv', version: '2.0.0' }] }),
    makePlugin('consumer-v1', { requires: [{ capability: 'storage.kv', range: '^1.0.0' }] }),
    makePlugin('consumer-any', { requires: [{ capability: 'storage.kv', range: '*' }] }),
  ];

  const auto = resolvePluginGraph(plugins);
  assert.equal(auto.activeCapabilityProvider['storage.kv'].pluginId, 'store-b');
  assert.equal(auto.resolvedProviders['consumer-v1']['storage.kv'], 'store-a');
  assert.equal(auto.resolvedProviders['consumer-any']['storage.kv'], 'store-b');
  assert.ok(auto.mountOrder.indexOf('store-b') < auto.mountOrder.indexOf('consumer-any'));
  assert.ok(auto.mountOrder.indexOf('store-a') < auto.mountOrder.indexOf('consumer-v1'));

  const bound = resolvePluginGraph(plugins, { 'storage.kv': 'store-a' });
  assert.equal(bound.activeCapabilityProvider['storage.kv'].pluginId, 'store-a');
  assert.equal(bound.resolvedProviders['consumer-any']['storage.kv'], 'store-a');
});

test('detects dependency cycles and excludes them from mountOrder', () => {
  const plugins = [
    makePlugin('alpha', {
      provides: [{ capability: 'cap.a', version: '1.0.0' }],
      requires: [{ capability: 'cap.b', range: '^1.0.0' }],
    }),
    makePlugin('beta', {
      provides: [{ capability: 'cap.b', version: '1.0.0' }],
      requires: [{ capability: 'cap.a', range: '^1.0.0' }],
    }),
    makePlugin('leaf', {
      provides: [{ capability: 'cap.leaf', version: '1.0.0' }],
    }),
  ];

  const res = resolvePluginGraph(plugins);
  assert.ok(res.cycles.length >= 1);
  assert.deepEqual(res.mountOrder, ['leaf']);
  assert.ok(res.missingByPlugin['alpha'].some((m) => m.startsWith('cycle:')));
  assert.ok(res.missingByPlugin['beta'].some((m) => m.startsWith('cycle:')));
});

test('propagates transitive missing dependencies for required edges only', () => {
  const plugins = [
    makePlugin('mid', {
      provides: [{ capability: 'cap.mid', version: '1.0.0' }],
      requires: [{ capability: 'cap.base', range: '^1.0.0' }],
    }),
    makePlugin('top', {
      requires: [{ capability: 'cap.mid', range: '^1.0.0' }],
    }),
    makePlugin('opt-user', {
      optionalRequires: [{ capability: 'cap.mid', range: '^1.0.0' }],
    }),
  ];

  const res = resolvePluginGraph(plugins);
  assert.deepEqual(res.missingByPlugin['mid'], ['cap.base@^1.0.0']);
  assert.ok(res.missingByPlugin['top'][0].includes('provider mid unavailable'));
  assert.deepEqual(res.missingByPlugin['opt-user'], []);

  const graph = buildDependencyGraph(plugins);
  assert.equal(graph.missing.length, 1);
  assert.equal(graph.missing[0].pluginId, 'mid');
});

test('getTransitiveDependents returns reverse topological consumers-first order', () => {
  const resolvedProviders = {
    mid: { 'cap.base': 'base' },
    top: { 'cap.mid': 'mid' },
    side: { 'cap.base': 'base' },
  };

  const deps = getTransitiveDependents('base', resolvedProviders);
  assert.ok(deps.includes('mid'));
  assert.ok(deps.includes('top'));
  assert.ok(deps.includes('side'));
  assert.ok(deps.indexOf('top') < deps.indexOf('mid'));
});
