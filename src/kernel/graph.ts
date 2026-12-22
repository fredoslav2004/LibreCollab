import semver from 'semver';
import type { DependencyGraph, PluginManifest, PluginStatus } from './types.js';

export interface GraphPluginInput {
  id: string;
  manifest: PluginManifest;
  enabled: boolean;
  status?: PluginStatus;
  error?: string;
}

export interface ResolutionResult {
  /** Enabled plugins ordered so providers come before consumers */
  mountOrder: string[];
  /** Enabled pluginId -> (capability -> chosen provider pluginId) */
  resolvedProviders: Record<string, Record<string, string>>;
  /** Enabled pluginId -> human-readable missing/incompatible capability errors */
  missingByPlugin: Record<string, string[]>;
  /** Capability -> winning provider pluginId */
  activeCapabilityProvider: Record<string, { pluginId: string; version: string }>;
  /** Cycles detected in the enabled dependency graph */
  cycles: string[][];
}

export function resolvePluginGraph(
  plugins: GraphPluginInput[],
  bindings: Record<string, string> = {},
): ResolutionResult {
  const byId = new Map<string, GraphPluginInput>();
  for (const p of plugins) byId.set(p.id, p);

  const enabled = plugins.filter((p) => p.enabled);
  const providersByCap = new Map<string, Array<{ pluginId: string; version: string }>>();

  for (const p of enabled) {
    for (const prov of p.manifest.provides) {
      const list = providersByCap.get(prov.capability) ?? [];
      list.push({ pluginId: p.id, version: prov.version });
      providersByCap.set(prov.capability, list);
    }
  }

  // Sort candidates deterministically: explicit binding first, then highest semver, then id asc
  const pickProvider = (
    capability: string,
    range: string,
  ): { pluginId: string; version: string } | null => {
    const candidates = providersByCap.get(capability) ?? [];
    const matching = candidates.filter((c) => semver.satisfies(c.version, range));
    if (matching.length === 0) return null;

    const bound = bindings[capability];
    if (bound) {
      const exact = matching.find((c) => c.pluginId === bound);
      if (exact) return exact;
    }

    matching.sort((a, b) => {
      const cmp = semver.rcompare(a.version, b.version);
      if (cmp !== 0) return cmp;
      return a.pluginId.localeCompare(b.pluginId);
    });
    return matching[0];
  };

  const activeCapabilityProvider: Record<string, { pluginId: string; version: string }> = {};
  for (const [cap] of providersByCap) {
    const picked = pickProvider(cap, '*');
    if (picked) activeCapabilityProvider[cap] = picked;
  }

  const resolvedProviders: Record<string, Record<string, string>> = {};
  const missingByPlugin: Record<string, string[]> = {};
  const depsByPlugin = new Map<string, Set<string>>();

  for (const p of enabled) {
    resolvedProviders[p.id] = {};
    missingByPlugin[p.id] = [];
    depsByPlugin.set(p.id, new Set());

    for (const req of p.manifest.requires) {
      const chosen = pickProvider(req.capability, req.range);
      if (!chosen) {
        missingByPlugin[p.id].push(`${req.capability}@${req.range}`);
      } else if (chosen.pluginId !== p.id) {
        resolvedProviders[p.id][req.capability] = chosen.pluginId;
        depsByPlugin.get(p.id)!.add(chosen.pluginId);
      }
    }

    for (const req of p.manifest.optionalRequires) {
      const chosen = pickProvider(req.capability, req.range);
      if (chosen && chosen.pluginId !== p.id) {
        resolvedProviders[p.id][req.capability] = chosen.pluginId;
        depsByPlugin.get(p.id)!.add(chosen.pluginId);
      }
    }
  }

  // Kahn's algorithm for topological ordering (providers before consumers) + cycle detection
  const inDegree = new Map<string, number>();
  const consumers = new Map<string, Set<string>>();
  for (const p of enabled) {
    inDegree.set(p.id, 0);
    consumers.set(p.id, new Set());
  }

  for (const [consumerId, deps] of depsByPlugin) {
    for (const depId of deps) {
      inDegree.set(consumerId, (inDegree.get(consumerId) ?? 0) + 1);
      consumers.get(depId)?.add(consumerId);
    }
  }

  const ready: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) ready.push(id);
  }
  ready.sort();

  const mountOrder: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    mountOrder.push(id);
    for (const nextId of consumers.get(id) ?? []) {
      const deg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) {
        ready.push(nextId);
        ready.sort();
      }
    }
  }

  const cycles: string[][] = [];
  if (mountOrder.length < enabled.length) {
    const remaining = new Set(enabled.map((p) => p.id).filter((id) => !mountOrder.includes(id)));
    const visited = new Set<string>();
    const stack: string[] = [];
    const onStack = new Set<string>();

    const dfs = (id: string) => {
      visited.add(id);
      stack.push(id);
      onStack.add(id);
      for (const dep of depsByPlugin.get(id) ?? []) {
        if (!remaining.has(dep)) continue;
        if (!visited.has(dep)) {
          dfs(dep);
        } else if (onStack.has(dep)) {
          const idx = stack.indexOf(dep);
          cycles.push([...stack.slice(idx), dep]);
        }
      }
      stack.pop();
      onStack.delete(id);
    };

    for (const id of remaining) {
      if (!visited.has(id)) dfs(id);
    }
    for (const cycle of cycles) {
      for (const id of cycle) {
        if (!missingByPlugin[id].some((m) => m.startsWith('cycle:'))) {
          missingByPlugin[id].push(`cycle: ${cycle.join(' -> ')}`);
        }
      }
    }
  }

  // Propagate transitive missing dependencies for required edges only
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of enabled) {
      if (missingByPlugin[p.id].length > 0) continue;
      for (const req of p.manifest.requires) {
        const providerId = resolvedProviders[p.id][req.capability];
        if (providerId && (missingByPlugin[providerId]?.length ?? 0) > 0) {
          missingByPlugin[p.id].push(`${req.capability} (provider ${providerId} unavailable)`);
          changed = true;
        }
      }
    }
  }

  return {
    mountOrder,
    resolvedProviders,
    missingByPlugin,
    activeCapabilityProvider,
    cycles,
  };
}

/**
 * Returns all enabled transitive dependents of `rootId` ordered consumers-first
 * (reverse topological order) so unloading tears down dependents before providers.
 */
export function getTransitiveDependents(
  rootId: string,
  resolvedProviders: Record<string, Record<string, string>>,
): string[] {
  const reverse = new Map<string, Set<string>>();
  for (const [consumerId, map] of Object.entries(resolvedProviders)) {
    for (const providerId of Object.values(map)) {
      const set = reverse.get(providerId) ?? new Set();
      set.add(consumerId);
      reverse.set(providerId, set);
    }
  }

  const visited = new Set<string>();
  const postOrder: string[] = [];
  const dfs = (id: string) => {
    for (const consumerId of reverse.get(id) ?? []) {
      if (!visited.has(consumerId)) {
        visited.add(consumerId);
        dfs(consumerId);
        postOrder.push(consumerId);
      }
    }
  };
  dfs(rootId);
  return postOrder;
}

export function buildDependencyGraph(
  plugins: GraphPluginInput[],
  bindings: Record<string, string> = {},
): DependencyGraph {
  const res = resolvePluginGraph(plugins, bindings);
  const edges: DependencyGraph['edges'] = [];
  const missing: DependencyGraph['missing'] = [];

  for (const p of plugins) {
    if (!p.enabled) continue;
    for (const req of p.manifest.requires) {
      const to = res.resolvedProviders[p.id]?.[req.capability];
      if (to) {
        edges.push({ from: p.id, to, capability: req.capability, range: req.range, optional: false });
      } else {
        missing.push({ pluginId: p.id, capability: req.capability, range: req.range });
      }
    }
    for (const req of p.manifest.optionalRequires) {
      const to = res.resolvedProviders[p.id]?.[req.capability];
      if (to) {
        edges.push({ from: p.id, to, capability: req.capability, range: req.range, optional: true });
      }
    }
  }

  return {
    nodes: plugins.map((p) => ({
      id: p.id,
      name: p.manifest.name,
      version: p.manifest.version,
      category: p.manifest.category,
      enabled: p.enabled,
      status: p.status ?? (p.enabled ? 'pending' : 'disabled'),
      provides: p.manifest.provides.map((c) => `${c.capability}@${c.version}`),
      error: p.error,
    })),
    edges,
    missing,
  };
}
