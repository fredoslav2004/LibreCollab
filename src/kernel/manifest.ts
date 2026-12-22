import { z } from 'zod';
import semver from 'semver';
import type { PluginManifest } from './types.js';

export const PLUGIN_ID_REGEX = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const CAPABILITY_REGEX = /^[a-z0-9][a-z0-9._-]{1,80}$/;

const SemverString = z.string().refine((v) => semver.valid(v) !== null, {
  message: 'Must be a valid semver version (e.g. 1.0.0)',
});

const SemverRangeString = z.string().refine((v) => semver.validRange(v) !== null, {
  message: 'Must be a valid semver range (e.g. ^1.0.0 or *)',
});

export const SafeRelativeFile = z
  .string()
  .min(1)
  .max(120)
  .refine(
    (p) =>
      !p.startsWith('/') &&
      !p.includes('\\') &&
      !p.split('/').some((seg) => seg === '..' || seg === '' || seg === '.'),
    { message: 'File path must be a clean relative path without ..' },
  );

export const PluginManifestSchema = z.object({
  id: z.string().regex(PLUGIN_ID_REGEX, {
    message: 'Plugin id must match ^[a-z0-9][a-z0-9-]{1,63}$',
  }),
  name: z.string().min(1).max(120),
  version: SemverString,
  description: z.string().max(1000).default(''),
  category: z
    .enum(['storage', 'protocol', 'app', 'renderer', 'ui', 'ai', 'admin', 'custom'])
    .default('custom'),
  author: z.string().max(120).optional(),
  license: z.string().max(64).optional(),
  provides: z
    .array(
      z.object({
        capability: z.string().regex(CAPABILITY_REGEX),
        version: SemverString,
        description: z.string().max(300).optional(),
      }),
    )
    .default([]),
  requires: z
    .array(
      z.object({
        capability: z.string().regex(CAPABILITY_REGEX),
        range: SemverRangeString.default('*'),
      }),
    )
    .default([]),
  optionalRequires: z
    .array(
      z.object({
        capability: z.string().regex(CAPABILITY_REGEX),
        range: SemverRangeString.default('*'),
      }),
    )
    .default([]),
  server: SafeRelativeFile.optional(),
  client: SafeRelativeFile.optional(),
  clientStyles: SafeRelativeFile.optional(),
  configSchema: z.record(z.string(), z.unknown()).optional(),
  defaultConfig: z.record(z.string(), z.unknown()).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  system: z.boolean().optional(),
  core: z.boolean().optional(),
  defaultEnabled: z.boolean().optional(),
});

export function parseManifest(input: unknown): PluginManifest {
  return PluginManifestSchema.parse(input) as PluginManifest;
}

export function assertValidPluginId(id: string): string {
  if (!PLUGIN_ID_REGEX.test(id)) {
    throw new Error(`Invalid plugin id "${id}". Must match ${PLUGIN_ID_REGEX.source}`);
  }
  return id;
}

export function assertSafeExtraPath(relPath: string): string {
  return SafeRelativeFile.parse(relPath);
}
