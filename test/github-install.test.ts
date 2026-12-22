import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { resolvePluginSourceUrl, verifyBundleSha256 } from '../src/kernel/plugin-source.js';

const SHA = '0123456789abcdef0123456789abcdef01234567';

test('accepts pinned GitHub commit SHA and semver tag', () => {
  const bySha = resolvePluginSourceUrl(`github:acme/my-plugin#${SHA}`);
  assert.equal(bySha.kind, 'github');
  assert.equal(bySha.pinned, true);
  assert.equal(bySha.refKind, 'commit');
  assert.equal(bySha.fetchUrl, `https://raw.githubusercontent.com/acme/my-plugin/${SHA}/plugin.bundle.json`);

  const byTag = resolvePluginSourceUrl('https://github.com/acme/my-plugin', { ref: 'v1.2.3', path: 'dist/bundle.json' });
  assert.equal(byTag.kind, 'github');
  assert.equal(byTag.pinned, true);
  assert.equal(byTag.refKind, 'tag');
  assert.equal(byTag.fetchUrl, 'https://raw.githubusercontent.com/acme/my-plugin/v1.2.3/dist/bundle.json');
});

test('rejects unpinned GitHub repos and floating branches unless allowUnpinned is set', () => {
  assert.throws(() => resolvePluginSourceUrl('https://github.com/acme/my-plugin'), /pinned commit SHA/i);
  assert.throws(() => resolvePluginSourceUrl('github:acme/my-plugin#main'), /unpinned/i);
  assert.throws(() => resolvePluginSourceUrl('https://raw.githubusercontent.com/acme/my-plugin/main/plugin.bundle.json'), /unpinned/i);

  const allowed = resolvePluginSourceUrl('github:acme/my-plugin#main', { allowUnpinned: true });
  assert.equal(allowed.pinned, false);
  assert.ok(allowed.warnings.some((w) => /unpinned/i.test(w)));
});

test('verifies SHA-256 checksums for plugin bundles', () => {
  const body = '{"manifest":{"id":"demo"}}';
  const digest = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
  assert.equal(verifyBundleSha256(body, digest), digest);
  assert.throws(() => verifyBundleSha256(body, '0'.repeat(64)), /SHA-256 integrity mismatch/i);
});
