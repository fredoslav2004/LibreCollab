import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');

async function copyDir(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
    }
  }
}

await copyDir(path.join(root, 'src', 'public'), path.join(distDir, 'public'));

// Stage MIT vendor browser ESM libraries so plugins never depend on external CDNs
const vendorDir = path.join(distDir, 'public', 'vendor');
await fs.mkdir(vendorDir, { recursive: true });
await fs.copyFile(
  path.join(root, 'node_modules', 'marked', 'lib', 'marked.esm.js'),
  path.join(vendorDir, 'marked.esm.js'),
);
await fs.copyFile(
  path.join(root, 'node_modules', 'dompurify', 'dist', 'purify.es.mjs'),
  path.join(vendorDir, 'dompurify.es.mjs'),
);
const mermaidDist = path.join(root, 'node_modules', 'mermaid', 'dist');
await fs.copyFile(
  path.join(mermaidDist, 'mermaid.esm.min.mjs'),
  path.join(vendorDir, 'mermaid.esm.min.mjs'),
);
const mermaidChunks = path.join(mermaidDist, 'chunks');
try {
  await copyDir(mermaidChunks, path.join(vendorDir, 'chunks'));
} catch {
  // Older/newer mermaid builds may inline chunks
}

console.log('Copied public shell and vendor ESM assets to dist/public');
