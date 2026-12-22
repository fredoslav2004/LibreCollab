import crypto from 'node:crypto';
import type { InstallUrlOptions } from './types.js';

export interface ResolvedPluginSource {
  rawInput: string;
  fetchUrl: string;
  kind: 'github' | 'url';
  pinned: boolean;
  ref?: string;
  refKind?: 'commit' | 'tag' | 'branch';
  repo?: string;
  expectedSha256?: string;
  warnings: string[];
}

const SHA40_RE = /^[0-9a-f]{40}$/i;
const SEMVER_TAG_RE = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const FLOATING_REFS = new Set(['main', 'master', 'head', 'develop', 'dev', 'latest', 'canary', 'nightly']);
const SHA256_RE = /^[0-9a-f]{64}$/i;

export function classifyRef(ref: string): 'commit' | 'tag' | 'branch' {
  const clean = ref.trim();
  if (SHA40_RE.test(clean)) return 'commit';
  if (SEMVER_TAG_RE.test(clean)) return 'tag';
  if (FLOATING_REFS.has(clean.toLowerCase())) return 'branch';
  // Treat arbitrary ref names (like feature/foo) as unpinned branches for safety.
  return 'branch';
}

export function resolvePluginSourceUrl(rawUrl: string, options: InstallUrlOptions = {}): ResolvedPluginSource {
  const input = String(rawUrl || '').trim();
  if (!input) throw new Error('Plugin source URL is required');

  const expectedSha256 = options.expectedSha256?.trim().toLowerCase() || undefined;
  if (expectedSha256 && !SHA256_RE.test(expectedSha256)) {
    throw new Error('expectedSha256 must be a 64-character lowercase/uppercase hex SHA-256 digest');
  }

  const warnings: string[] = [];

  // Shorthand: github:owner/repo#ref[:path]
  if (input.startsWith('github:')) {
    const body = input.slice('github:'.length);
    const [repoAndPath, hashRef] = body.split('#');
    const [owner, repo, ...restPath] = repoAndPath.split('/').filter(Boolean);
    if (!owner || !repo) {
      throw new Error('GitHub shorthand must look like github:owner/repo#<commit-sha-or-tag>');
    }
    const ref = (options.ref || hashRef || '').trim();
    const relPath = (options.path || (restPath.length ? restPath.join('/') : 'plugin.bundle.json')).replace(/^\/+/, '');
    if (!ref) {
      throw new Error(
        `GitHub plugin "${owner}/${repo}" must pin a commit SHA or semver tag (e.g. github:${owner}/${repo}#<40-char-sha> or #v1.0.0)`,
      );
    }
    const refKind = classifyRef(ref);
    const pinned = refKind === 'commit' || refKind === 'tag';
    if (!pinned && !options.allowUnpinned) {
      throw new Error(
        `Refusing unpinned GitHub ref "${ref}". Pin a 40-char commit SHA or semver tag (e.g. v1.0.0), or explicitly enable allowUnpinned.`,
      );
    }
    if (!pinned) warnings.push(`Unpinned GitHub ref "${ref}" — supply-chain risk if upstream changes.`);
    if (refKind === 'tag') warnings.push(`Tag "${ref}" is preferred over a branch, though a 40-char commit SHA is immutable.`);
    return {
      rawInput: input,
      fetchUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${relPath}`,
      kind: 'github',
      pinned,
      ref,
      refKind,
      repo: `${owner}/${repo}`,
      expectedSha256,
      warnings,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error(`Invalid plugin URL: "${input}"`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http/https or github: plugin URLs are supported');
  }

  // Standard GitHub repo / blob URL: https://github.com/<owner>/<repo>[/blob/<ref>/<path>]
  if (parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('GitHub URL must include owner and repository (https://github.com/owner/repo)');
    }
    const [owner, rawRepo, mode, urlRef, ...rest] = parts;
    const repo = rawRepo.replace(/\.git$/i, '');
    let ref = (options.ref || '').trim();
    let relPath = (options.path || 'plugin.bundle.json').replace(/^\/+/, '');
    if (mode === 'blob' || mode === 'raw') {
      if (!ref && urlRef) ref = decodeURIComponent(urlRef);
      if (!options.path && rest.length > 0) relPath = rest.join('/');
    } else if (!ref && parsed.hash) {
      ref = decodeURIComponent(parsed.hash.slice(1));
    }
    if (!ref) {
      throw new Error(
        `GitHub repository "${owner}/${repo}" requires a pinned commit SHA or semver tag (e.g. ref=v1.0.0 or a 40-char commit SHA).`,
      );
    }
    const refKind = classifyRef(ref);
    const pinned = refKind === 'commit' || refKind === 'tag';
    if (!pinned && !options.allowUnpinned) {
      throw new Error(
        `Refusing unpinned GitHub ref "${ref}". Pin a 40-char commit SHA or semver tag (e.g. v1.0.0), or explicitly enable allowUnpinned.`,
      );
    }
    if (!pinned) warnings.push(`Unpinned GitHub ref "${ref}" — upstream commits can change without warning.`);
    if (refKind === 'tag') warnings.push(`Tag "${ref}" is pinned; for strict immutability prefer a 40-char commit SHA.`);
    return {
      rawInput: input,
      fetchUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${relPath}`,
      kind: 'github',
      pinned,
      ref,
      refKind,
      repo: `${owner}/${repo}`,
      expectedSha256,
      warnings,
    };
  }

  // Raw GitHub URL: https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>
  if (parsed.hostname === 'raw.githubusercontent.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 4) {
      throw new Error('raw.githubusercontent.com URL must include owner, repo, ref, and file path');
    }
    const [owner, repo, rawRef, ...rest] = parts;
    const ref = decodeURIComponent(options.ref || rawRef);
    const refKind = classifyRef(ref);
    const pinned = refKind === 'commit' || refKind === 'tag';
    if (!pinned && !options.allowUnpinned) {
      throw new Error(
        `Refusing unpinned raw GitHub ref "${ref}". Pin a 40-char commit SHA or semver tag, or explicitly enable allowUnpinned.`,
      );
    }
    if (!pinned) warnings.push(`Unpinned raw GitHub ref "${ref}" — upstream can change silently.`);
    const relPath = (options.path || rest.join('/')).replace(/^\/+/, '');
    return {
      rawInput: input,
      fetchUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${relPath}`,
      kind: 'github',
      pinned,
      ref,
      refKind,
      repo: `${owner}/${repo}`,
      expectedSha256,
      warnings,
    };
  }

  if (parsed.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
    warnings.push('Using plain HTTP for a remote plugin bundle; prefer HTTPS with a SHA-256 digest.');
  }
  if (!expectedSha256) {
    warnings.push('No SHA-256 digest supplied — consider pinning the bundle hash for integrity.');
  }

  return {
    rawInput: input,
    fetchUrl: parsed.toString(),
    kind: 'url',
    pinned: Boolean(expectedSha256),
    expectedSha256,
    warnings,
  };
}

export function verifyBundleSha256(rawText: string, expectedSha256?: string): string {
  const actual = crypto.createHash('sha256').update(rawText, 'utf8').digest('hex');
  if (expectedSha256 && actual.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error(`SHA-256 integrity mismatch: expected ${expectedSha256.toLowerCase()}, got ${actual}`);
  }
  return actual;
}
