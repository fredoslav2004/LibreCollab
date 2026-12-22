#!/usr/bin/env node
/**
 * Idempotent rich demo seed script for LibreCollab.
 *
 * Usage:
 *   node scripts/seed-demo.mjs --url https://collab.eduardfekete.com --email you@example.com --password '...'
 *   node scripts/seed-demo.mjs --url http://127.0.0.1:3000 --token lcp_...
 *   LC_URL=... LC_TOKEN=... node scripts/seed-demo.mjs
 */

const args = process.argv.slice(2);
function getArg(name, envName, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1] !== undefined) return args[idx + 1];
  return process.env[envName] || fallback;
}

const BASE_URL = getArg('url', 'LC_URL', 'http://127.0.0.1:3000').replace(/\/+$/, '');
const EMAIL = getArg('email', 'LC_EMAIL', '');
const PASSWORD = getArg('password', 'LC_PASSWORD', '');
const TOKEN = getArg('token', 'LC_TOKEN', '');

const PRESERVE_SLUGS = new Set([
  'general/welcome',
  'architecture/adr-0001-capability-kernel',
]);

let authCookie = '';

async function apiFetch(pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (TOKEN) headers['Authorization'] = `Bearer ${TOKEN}`;
  else if (authCookie) headers['Cookie'] = authCookie;

  const res = await fetch(`${BASE_URL}${pathname}`, { ...opts, headers });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json
  }
  if (!res.ok) {
    throw new Error(`${opts.method || 'GET'} ${pathname} failed (${res.status}): ${json?.error || text.slice(0, 200)}`);
  }
  return { res, json };
}

async function authenticate() {
  const { json: boot } = await apiFetch('/api/kernel/bootstrap');
  if (!boot.authRequired || boot.principal) {
    console.log(`Authenticated as ${boot.principal?.email || 'anonymous (auth disabled)'}`);
    return;
  }
  if (TOKEN) {
    throw new Error('Provided LC_TOKEN was rejected by server.');
  }
  if (!EMAIL || !PASSWORD) {
    throw new Error('Authentication required. Provide --token or --email + --password (or LC_TOKEN / LC_EMAIL / LC_PASSWORD).');
  }
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Login failed (${res.status}): ${body.error || 'unknown error'}`);
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) authCookie = setCookie.split(';')[0];
  console.log(`Logged in as ${body.principal?.email || EMAIL}`);
}

async function ensureMarketplacePlugins() {
  const wanted = ['renderer-json', 'adr-records', 'kanban-board'];
  const { json } = await apiFetch('/api/kernel/marketplace');
  const items = json.items || [];
  for (const id of wanted) {
    const match = items.find((m) => m.id === id);
    if (!match) {
      console.warn(`Marketplace plugin "${id}" not found in catalog — skipping`);
      continue;
    }
    if (match.installed && match.enabled) {
      console.log(`  [plugin] ${id}: already active`);
      continue;
    }
    await apiFetch('/api/kernel/marketplace/install', {
      method: 'POST',
      body: JSON.stringify({ id }),
    });
    console.log(`  [plugin] ${id}: installed & enabled`);
  }
}

// --- Rich Demo Content ---
const HTML_PALETTE_STUDIO = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0; padding: 18px; background: #0f172a; color: #e2e8f0; }
  h1 { font-size: 16px; margin: 0 0 12px; display: flex; justify-content: space-between; align-items: center; }
  .controls { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; font-size: 13px; }
  input[type=range] { width: 150px; accent-color: #38bdf8; }
  .swatches { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 10px; }
  .swatch { border-radius: 10px; padding: 14px 10px 10px; border: 1px solid rgba(255,255,255,.15); cursor: pointer; transition: transform .12s; min-height: 82px; display: flex; flex-direction: column; justify-content: space-between; }
  .swatch:hover { transform: translateY(-2px); }
  .hex { font-family: ui-monospace, monospace; font-weight: 700; font-size: 13px; }
  .meta { font-size: 11px; opacity: .9; }
  .toast { font-size: 12px; color: #38bdf8; }
</style>
</head>
<body>
  <h1><span>Color Palette & Contrast Studio</span><span class="toast" id="msg">Click a swatch to copy</span></h1>
  <div class="controls">
    <label>Hue <input id="hue" type="range" min="0" max="360" value="212" /> <span id="hueVal">212°</span></label>
    <label>Sat <input id="sat" type="range" min="15" max="95" value="72" /> <span id="satVal">72%</span></label>
    <button id="rand" style="padding:5px 10px;border-radius:6px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;cursor:pointer">Randomize</button>
  </div>
  <div class="swatches" id="grid"></div>
<script>
  const stops = [94, 84, 70, 56, 44, 30, 18];
  const hslToHex = (h, s, l) => {
    s /= 100; l /= 100;
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return '#' + [0, 8, 4].map(n => Math.round(255 * f(n)).toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  const lum = (hex) => {
    const [r,g,b] = [1,3,5].map(i => { const c = parseInt(hex.slice(i,i+2),16)/255; return c <= 0.03928 ? c/12.92 : Math.pow((c+0.055)/1.055,2.4); });
    return 0.2126*r + 0.7152*g + 0.0722*b;
  };
  const ratio = (a, b) => { const la = lum(a), lb = lum(b); return ((Math.max(la,lb)+0.05)/(Math.min(la,lb)+0.05)).toFixed(1); };
  const grid = document.getElementById('grid');
  const hue = document.getElementById('hue'), sat = document.getElementById('sat');
  const render = () => {
    const h = +hue.value, s = +sat.value;
    document.getElementById('hueVal').textContent = h + '°';
    document.getElementById('satVal').textContent = s + '%';
    grid.innerHTML = stops.map(l => {
      const hex = hslToHex(h, s, l);
      const fg = l > 58 ? '#0f172a' : '#ffffff';
      return \`<div class="swatch" data-hex="\${hex}" style="background:\${hex};color:\${fg}"><span class="hex">\${hex}</span><span class="meta">L\${l} · \${ratio(hex, fg)}:1</span></div>\`;
    }).join('');
    grid.querySelectorAll('.swatch').forEach(el => el.onclick = async () => {
      const hex = el.dataset.hex;
      try { await navigator.clipboard.writeText(hex); } catch {}
      document.getElementById('msg').textContent = 'Copied ' + hex;
    });
  };
  hue.oninput = sat.oninput = render;
  document.getElementById('rand').onclick = () => { hue.value = Math.floor(Math.random()*360); render(); };
  render();
</script>
</body>
</html>`;

const HTML_LATENCY_SIM = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 14px; background: #090d16; color: #e5e7eb; font-family: ui-monospace, monospace; }
  .bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; font-size: 12px; }
  button { padding: 4px 10px; border: 1px solid #38bdf8; background: #0c4a6e; color: #e0f2fe; border-radius: 5px; cursor: pointer; font: inherit; }
  canvas { width: 100%; height: 220px; display: block; border: 1px solid #1f2937; border-radius: 8px; background: #0f172a; }
</style>
</head>
<body>
  <div class="bar">
    <span>Kernel Request Bus Simulation (opaque iframe sandbox)</span>
    <div>
      <button id="burst">Trigger Hot-Swap Burst</button>
      <span id="stat" style="margin-left:8px;color:#38bdf8">0 req/s</span>
    </div>
  </div>
  <canvas id="c" width="760" height="220"></canvas>
<script>
  const c = document.getElementById('c'), ctx = c.getContext('2d');
  const nodes = [
    { x: 90, y: 110, label: 'HTTP / MCP', color: '#38bdf8' },
    { x: 280, y: 110, label: 'Kernel', color: '#a78bfa' },
    { x: 500, y: 55, label: 'Postgres', color: '#34d399' },
    { x: 500, y: 110, label: 'Redis SSE', color: '#fbbf24' },
    { x: 500, y: 165, label: 'UI Shell', color: '#f472b6' },
    { x: 670, y: 110, label: 'Client', color: '#60a5fa' },
  ];
  const edges = [[0,1],[1,2],[1,3],[1,4],[2,5],[3,5],[4,5]];
  let packets = [];
  let count = 0;
  const spawn = (n=1) => {
    for (let i=0;i<n;i++) {
      const target = [2,3,4][Math.floor(Math.random()*3)];
      packets.push({ path:[0,1,target,5], seg:0, t:0, speed:0.015+Math.random()*0.02, color:nodes[target].color });
      count++;
    }
  };
  document.getElementById('burst').onclick = () => spawn(12);
  setInterval(() => spawn(2), 450);
  setInterval(() => { document.getElementById('stat').textContent = count + ' req/s'; count = 0; }, 1000);
  function draw() {
    ctx.clearRect(0,0,c.width,c.height);
    ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2;
    edges.forEach(([a,b]) => { ctx.beginPath(); ctx.moveTo(nodes[a].x,nodes[a].y); ctx.lineTo(nodes[b].x,nodes[b].y); ctx.stroke(); });
    packets = packets.filter(p => p.seg < p.path.length-1);
    for (const p of packets) {
      const a = nodes[p.path[p.seg]], b = nodes[p.path[p.seg+1]];
      p.t += p.speed;
      if (p.t >= 1) { p.t = 0; p.seg++; continue; }
      const x = a.x + (b.x-a.x)*p.t, y = a.y + (b.y-a.y)*p.t;
      ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI*2); ctx.fill();
    }
    for (const n of nodes) {
      ctx.fillStyle = '#0f172a'; ctx.strokeStyle = n.color; ctx.lineWidth = 2;
      ctx.fillRect(n.x-48, n.y-18, 96, 36); ctx.strokeRect(n.x-48, n.y-18, 96, 36);
      ctx.fillStyle = '#f8fafc'; ctx.font = '12px ui-monospace, monospace'; ctx.textAlign = 'center'; ctx.fillText(n.label, n.x, n.y+4);
    }
    requestAnimationFrame(draw);
  }
  draw();
</script>
</body>
</html>`;

const HTML_POMODORO = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; background: #faf8f5; color: #292524; font-family: system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; gap: 14px; }
  .ring { position: relative; width: 150px; height: 150px; }
  svg { transform: rotate(-90deg); }
  .time { position: absolute; inset: 0; display: grid; place-items: center; font: 700 28px ui-monospace, monospace; }
  .btns { display: flex; gap: 8px; }
  button { padding: 7px 14px; border: 1px solid #d6d3d1; border-radius: 8px; background: #fff; color: #292524; font-weight: 600; cursor: pointer; }
  button.primary { background: #dc2626; border-color: #dc2626; color: #fff; }
  .note { font-size: 12px; color: #78716c; }
</style>
</head>
<body>
  <div class="ring">
    <svg width="150" height="150">
      <circle cx="75" cy="75" r="64" fill="none" stroke="#e7e5e4" stroke-width="10"/>
      <circle id="prog" cx="75" cy="75" r="64" fill="none" stroke="#dc2626" stroke-width="10" stroke-linecap="round" stroke-dasharray="402.1" stroke-dashoffset="0"/>
    </svg>
    <div class="time" id="t">25:00</div>
  </div>
  <div class="btns">
    <button class="primary" id="start">Start</button>
    <button id="mode">Short Break (5m)</button>
    <button id="reset">Reset</button>
  </div>
  <div class="note">Runs completely inside an isolated srcdoc iframe</div>
<script>
  const C = 2 * Math.PI * 64;
  let total = 25*60, left = total, timer = null, isBreak = false;
  const draw = () => {
    const m = String(Math.floor(left/60)).padStart(2,'0'), s = String(left%60).padStart(2,'0');
    document.getElementById('t').textContent = m+':'+s;
    document.getElementById('prog').style.strokeDashoffset = String(C * (1 - left/total));
    document.getElementById('prog').setAttribute('stroke', isBreak ? '#059669' : '#dc2626');
  };
  document.getElementById('start').onclick = (e) => {
    if (timer) { clearInterval(timer); timer = null; e.target.textContent = 'Start'; return; }
    e.target.textContent = 'Pause';
    timer = setInterval(() => { if (left > 0) { left--; draw(); } else { clearInterval(timer); timer = null; } }, 1000);
  };
  document.getElementById('reset').onclick = () => { clearInterval(timer); timer = null; left = total; document.getElementById('start').textContent = 'Start'; draw(); };
  document.getElementById('mode').onclick = (e) => {
    isBreak = !isBreak; total = isBreak ? 5*60 : 25*60; left = total;
    clearInterval(timer); timer = null; document.getElementById('start').textContent = 'Start';
    e.target.textContent = isBreak ? 'Focus (25m)' : 'Short Break (5m)'; draw();
  };
  draw();
</script>
</body>
</html>`;

const HTML_UNIT_CALC = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 18px; background: #18181b; color: #f4f4f5; font-family: system-ui, sans-serif; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: #a1a1aa; }
  input { padding: 7px 10px; border: 1px solid #3f3f46; border-radius: 6px; background: #27272a; color: #f4f4f5; font: 600 14px ui-monospace, monospace; }
  .out { margin-top: 14px; padding: 12px; border: 1px solid #3f3f46; border-radius: 8px; background: #09090b; font: 13px ui-monospace, monospace; color: #a5f3fc; white-space: pre-wrap; }
</style>
</head>
<body>
  <div class="grid">
    <label>Pixels (px)<input id="px" type="number" value="24" /></label>
    <label>Root font (px)<input id="base" type="number" value="16" /></label>
    <label>Viewport width (px)<input id="vw" type="number" value="1440" /></label>
  </div>
  <div class="out" id="out"></div>
<script>
  const px = document.getElementById('px'), base = document.getElementById('base'), vw = document.getElementById('vw');
  const upd = () => {
    const p = +px.value || 0, b = Math.max(1, +base.value || 16), v = Math.max(1, +vw.value || 1440);
    const rem = (p / b).toFixed(4);
    const vwVal = ((p / v) * 100).toFixed(3);
    const pt = (p * 0.75).toFixed(2);
    const min = (p * 0.78).toFixed(1), max = (p * 1.15).toFixed(1);
    document.getElementById('out').textContent =
      \`rem:   \${rem}rem\npt:    \${pt}pt\nvw:    \${vwVal}vw\nclamp: clamp(\${min}px, \${vwVal}vw, \${max}px)\`;
  };
  px.oninput = base.oninput = vw.oninput = upd;
  upd();
</script>
</body>
</html>`;

const SEED_PAGES = [
  // === GENERAL ===
  {
    space: 'general',
    slug: 'getting-started',
    title: 'Getting Started Guide',
    mediaType: 'text/markdown',
    metadata: { icon: '🚀', cover: 'ocean', order: 1, tags: ['guide', 'onboarding'] },
    bodyText: `# Getting Started with LibreCollab

Welcome! LibreCollab is a **format-agnostic capability kernel** built for humans and AI agents working together over Streamable HTTP MCP.

## Core Concepts

Every feature — storage, auth, content protocols, renderers, and even the **entire UI shell** — runs as a modular plugin.

- [x] PostgreSQL + Redis backed persistence
- [x] Hot-reloadable plugins compiled via esbuild
- [x] Selectable standalone UI shells (\`ui-classic\`, \`ui-puml-plain\`, \`ui-notion\`)
- [x] 15-second confirm-or-revert lease for safe UI switching
- [ ] Connect your favorite AI agent via \`/mcp\`

## Quick Navigation

Press <kbd>Ctrl</kbd>+<kbd>K</kbd> in **Notion Layout** to jump to any page instantly, or use the topbar switcher in any UI to preview another shell.

<details>
<summary>How does the 15-second UI watchdog work?</summary>

When you switch UI shells, the kernel records a \`pendingUiRevert\` lease in \`state.json\` and starts a server-side timer. Meanwhile, the host loader renders an isolated **Shadow DOM** watchdog bar at the bottom of the viewport so a broken UI plugin can never hide the **Revert now** button. If the server crashes before you click **Keep UI**, booting auto-reverts cleanly.
</details>

## Explore the Demo Spaces

| Space | Highlights |
| --- | --- |
| \`architecture\` | ADRs, capability map, architecture overview |
| \`diagrams\` | 6 Mermaid diagram types + 4 PlantUML \`!theme plain\` diagrams |
| \`html-lab\` | 4 live interactive sandboxed HTML/JS apps (\`allow-scripts\` only) |
| \`media\` | Self-hosted H.264 MP4 video with HTTP \`Range\` seeking & gallery |
| \`data\` | Sortable/filterable CSV datasets + JSON kernel config |
| \`planning\` | Kanban board & release checklist |
`,
  },
  {
    space: 'general',
    slug: 'keyboard-shortcuts',
    title: 'Keyboard Shortcuts',
    mediaType: 'text/markdown',
    metadata: { icon: '⌨️', order: 1, parentSlug: 'general/getting-started', tags: ['tips'] },
    bodyText: `# Keyboard Shortcuts

| Shortcut | Scope | Action |
| --- | --- | --- |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> / <kbd>⌘</kbd>+<kbd>K</kbd> | Notion Layout | Open Quick Find modal |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Quick Find | Move result highlight |
| <kbd>Enter</kbd> | Quick Find | Open selected page |
| <kbd>Esc</kbd> | Dialogs & Drawers | Close modal or mobile sidebar |
| <kbd>Tab</kbd> | All UIs | Keyboard focus traversal |

Tip: every UI preserves semantic focus rings and \`aria-current="page"\` indicators.
`,
  },
  {
    space: 'general',
    slug: 'changelog',
    title: 'Platform Changelog',
    mediaType: 'text/markdown',
    metadata: { icon: '📝', order: 2, parentSlug: 'general/getting-started', tags: ['release'] },
    bodyText: `# Platform Changelog

## v0.2.0 — Modular UI Shells & Rich Renderers

- Added <mark>ui.shell</mark> capability for standalone SPA UI plugins.
- Shipped \`ui-classic\`, \`ui-puml-plain\`, and \`ui-notion\`.
- Added 15-second confirm-or-revert kernel lease + Shadow DOM watchdog bar.
- Added \`renderer-html\` (opaque \`srcdoc\` sandbox), \`renderer-media\` (HTTP \`Range\` MP4 streaming), and \`renderer-csv\`.
- Enhanced \`renderer-mermaid\` with monochrome \`theme: 'base'\` rendering inside \`ui-puml-plain\`.
- Enhanced \`renderer-markdown\` with deduplicated heading IDs for TOC outlines and safe HTML elements.

## v0.1.0 — Capability Kernel Foundation

- Cordis capability kernel, dynamic esbuild compilation, rollback on error, RBAC roles, Streamable HTTP MCP, marketplace catalog.
`,
  },
  {
    space: 'general',
    slug: 'ui-shells-guide',
    title: 'UI Shells Guide',
    mediaType: 'text/markdown',
    metadata: { icon: '🎨', cover: 'sunset', order: 2, tags: ['ui', 'shells'] },
    bodyText: `# Selectable UI Shells

Switch between three completely distinct SPA shells from the topbar **UI** dropdown or the **UI Modules** view:

## Classic Shell (\`ui-classic\`)
The original LibreCollab layout with a persistent left rail, topbar switcher, and plugin-contributed views (\`plugin-pages\`, \`plugin-marketplace\`, \`protocol-mcp\`, \`plugin-admin-users\`).

## PUML Plain (\`ui-puml-plain\`)
Strict monochrome PlantUML \`!theme plain\` wireframe aesthetic:
- Pure black & white (inverted cleanly in dark mode)
- Zero border radius, zero shadows, zero accent colors
- ASCII \`├──\` / \`└──\` document tree and \`<<stereotype>>\` headers
- Automatic monochrome Mermaid diagram re-rendering

## Notion Layout (\`ui-notion\`)
Warm-neutral documentation workspace:
- Nested page tree from \`metadata.parentId\` with inline \`+\` subpage creation
- <kbd>Ctrl</kbd>+<kbd>K</kbd> Quick Find modal
- Cover banners, emoji icons, Properties drawer, Wide/Narrow toggle, and floating right TOC
- Favorites pinned in \`localStorage\`

## Safety Guarantee
Every UI switch begins as a **15-second trial**. If a shell fails to load or you don't click **Keep UI**, the server timer automatically restores the previous shell.
`,
  },
  {
    space: 'general',
    slug: 'rich-markdown-kitchen-sink',
    title: 'Rich Markdown Kitchen Sink',
    mediaType: 'text/markdown',
    metadata: { icon: '✨', cover: 'amber', order: 3, tags: ['markdown', 'showcase'] },
    bodyText: `# Rich Markdown Kitchen Sink

This single page demonstrates every enhanced element supported by \`renderer-markdown\`.

## Inline Formatting & Collapsibles

Use <mark>highlighted text</mark> for emphasis and <kbd>Ctrl</kbd>+<kbd>S</kbd> for shortcuts.

<details>
<summary>Expandable architecture note</summary>

DOMPurify permits safe semantic tags (\`details\`, \`summary\`, \`figure\`, \`figcaption\`, \`video\`, \`audio\`, \`mark\`, \`kbd\`, disabled checkbox \`input\`) while stripping \`script\`, \`iframe\`, \`style\`, and non-checkbox form inputs.
</details>

## Embedded Self-Hosted Video

<figure>
  <video controls playsinline preload="metadata" poster="/assets/plugins/renderer-media/files/demo-poster.png">
    <source src="/assets/plugins/renderer-media/files/demo.mp4" type="video/mp4" />
  </video>
  <figcaption>Served directly by the kernel with HTTP Range (206 Partial Content) support.</figcaption>
</figure>

## Fenced Interactive CSV

\`\`\`csv
plugin,category,reload_ms,status
ui-classic,ui,42,active
ui-puml-plain,ui,39,active
ui-notion,ui,51,active
renderer-html,renderer,18,active
renderer-media,renderer,21,active
renderer-csv,renderer,16,active
\`\`\`

## Fenced Sandboxed HTML Preview

\`\`\`html-preview
<!doctype html><html><body style="font-family:system-ui;padding:14px;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:space-between">
<span>Inline fenced widget inside Markdown</span>
<button onclick="this.textContent='Clicks: '+(+(this.dataset.n||0)+1);this.dataset.n=(+(this.dataset.n||0)+1)" style="padding:6px 12px;border-radius:6px;border:0;background:#38bdf8;color:#0f172a;font-weight:700;cursor:pointer">Click me</button>
</body></html>
\`\`\`

## Fenced Mermaid Diagram

\`\`\`mermaid
flowchart LR
  MD[Markdown] --> TOC[Heading IDs]
  MD --> DP[DOMPurify]
  MD --> BLK[Block Renderers]
  BLK --> MM[Mermaid]
  BLK --> CSV[CSV Table]
  BLK --> HTML[HTML Sandbox]
\`\`\`
`,
  },

  // === ARCHITECTURE ===
  {
    space: 'architecture',
    slug: 'overview',
    title: 'Architecture Overview',
    mediaType: 'text/markdown',
    metadata: { icon: '🏛️', cover: 'slate', order: 1, tags: ['architecture', 'kernel'] },
    bodyText: `# Architecture Overview

LibreCollab separates a **minimal immutable kernel** from **hot-swappable capability plugins**.

## Layer Stack

1. **Storage Layer**: \`storage-postgres\`, \`storage-redis\`, \`storage-blob\`
2. **Protocol Layer**: \`protocol-identity\`, \`protocol-roles\`, \`protocol-events\`, \`protocol-content\`, \`protocol-renderer\`, \`protocol-mcp\`
3. **Renderer Layer**: \`renderer-markdown\`, \`renderer-mermaid\`, \`renderer-plantuml\`, \`renderer-html\`, \`renderer-media\`, \`renderer-csv\`, \`renderer-json\`
4. **UI Shell Layer**: \`ui-classic\`, \`ui-puml-plain\`, \`ui-notion\` (capability: \`ui.shell\`)
5. **App Layer**: \`adr-records\`, \`kanban-board\`, and custom MCP-authored plugins

## Lifecycle & Safety

- Every plugin update compiles in isolation via **esbuild** and rolls back automatically on syntax or runtime failure.
- Changing \`ui.shell\` runs a persisted 15-second confirm-or-revert lease.
- Untrusted HTML widgets execute in opaque-origin \`srcdoc\` iframes with **no \`allow-same-origin\`**.
`,
  },
  {
    space: 'architecture',
    slug: 'capability-map',
    title: 'Capability Map',
    mediaType: 'text/markdown',
    metadata: { icon: '🗺️', order: 1, parentSlug: 'architecture/overview', tags: ['capabilities'] },
    bodyText: `# Capability Map

| Capability | Provider(s) | Purpose |
| --- | --- | --- |
| \`storage.postgres\` | \`storage-postgres\` | Relational persistence & migrations |
| \`storage.redis\` | \`storage-redis\` | Pub/sub & realtime fanout |
| \`protocol.identity\` | \`protocol-identity\` | Sessions, users, bearer tokens |
| \`protocol.content\` | \`protocol-content\` | Format-agnostic content CRUD & links |
| \`protocol.renderer\` | \`protocol-renderer\` | Media type registry |
| \`protocol.mcp\` | \`protocol-mcp\` | Streamable HTTP \`/mcp\` server |
| \`ui.shell\` | \`ui-classic\`, \`ui-puml-plain\`, \`ui-notion\` | Complete SPA workspace shell |
`,
  },
  {
    space: 'architecture',
    slug: 'adr-0002-selectable-ui-shells',
    title: 'ADR-0002: Selectable UI Shells with 15s Lease',
    mediaType: 'application/vnd.librecollab.adr+json',
    metadata: { icon: '🧭', order: 2, parentSlug: 'architecture/overview', tags: ['adr', 'ui'] },
    bodyText: JSON.stringify(
      {
        status: 'accepted',
        context:
          'Users and AI agents need to author and switch completely distinct workspace layouts (classic, PlantUML monochrome, Notion) without risking a permanently bricked browser interface.',
        decision:
          'Introduce the ui.shell capability with standalone SPA bundles loaded by a tiny bootstrap loader (src/public/shell.js). Switching UIs starts a persisted 15-second confirm-or-revert lease enforced by both the kernel and an isolated Shadow DOM watchdog bar.',
        consequences: [
          'Broken or hostile UI CSS cannot hide the Revert now button.',
          'Process restarts during an unconfirmed preview automatically revert to previousPluginId.',
          'Chained previews preserve the original stable UI as previousPluginId.',
        ],
      },
      null,
      2,
    ),
  },
  {
    space: 'architecture',
    slug: 'adr-0003-sandboxed-html-iframes',
    title: 'ADR-0003: Opaque-Origin HTML Preview Sandboxes',
    mediaType: 'application/vnd.librecollab.adr+json',
    metadata: { icon: '🛡️', order: 3, parentSlug: 'architecture/overview', tags: ['adr', 'security'] },
    bodyText: JSON.stringify(
      {
        status: 'accepted',
        context:
          'Teams want live interactive HTML/CSS/JS widgets inside documents without granting untrusted scripts access to session cookies, localStorage, or kernel APIs.',
        decision:
          'Render text/html, text/vnd.librecollab.widget+html, and fenced html-preview/html-live blocks exclusively inside <iframe sandbox="allow-scripts" referrerpolicy="no-referrer"> using srcdoc, explicitly omitting allow-same-origin.',
        consequences: [
          'Embedded widgets cannot read cookies, DOM, or call authenticated endpoints.',
          'Scripts, animations, and Canvas simulations remain fully interactive.',
        ],
      },
      null,
      2,
    ),
  },
  {
    space: 'architecture',
    slug: 'adr-0004-http-range-media-streaming',
    title: 'ADR-0004: HTTP Range Streaming for Plugin Media',
    mediaType: 'application/vnd.librecollab.adr+json',
    metadata: { icon: '📡', order: 4, parentSlug: 'architecture/overview', tags: ['adr', 'media'] },
    bodyText: JSON.stringify(
      {
        status: 'accepted',
        context:
          'Self-hosted HTML5 video requires byte-range seeking (206 Partial Content) and binary-safe file handling inside plugin directories.',
        decision:
          'Skip binary extensions when reading plugin source trees for UTF-8 editors, and serve /assets/plugins/:id/files/* with full Accept-Ranges: bytes, 206 Partial Content, and 416 handling.',
        consequences: [
          'Video scrubbing works seamlessly across Chromium, Firefox, and Safari.',
          'Plugin file edits never corrupt MP4 or PNG assets.',
        ],
      },
      null,
      2,
    ),
  },

  // === DIAGRAMS ===
  {
    space: 'diagrams',
    slug: 'index',
    title: 'Diagrams Gallery',
    mediaType: 'text/markdown',
    metadata: { icon: '📐', cover: 'mono', order: 1, tags: ['diagrams', 'mermaid', 'plantuml'] },
    bodyText: `# Diagrams Gallery

Browse **6 Mermaid diagram types** and **4 PlantUML \`!theme plain\` diagrams** as child pages below.

Switch to **PUML Plain** UI to see every Mermaid diagram automatically switch to crisp monochrome \`theme: 'base'\` styling in both light and dark modes!
`,
  },
  {
    space: 'diagrams',
    slug: 'mermaid-flowchart',
    title: 'Mermaid: Capability Dependency Flowchart',
    mediaType: 'text/vnd.mermaid',
    metadata: { icon: '🔀', order: 1, parentSlug: 'diagrams/index', tags: ['mermaid'] },
    bodyText: `flowchart LR
  subgraph Storage
    PG["storage-postgres"]
    RD["storage-redis"]
    BL["storage-blob"]
  end
  subgraph Protocol
    ID["protocol-identity"]
    CT["protocol-content"]
    EV["protocol-events"]
    RN["protocol-renderer"]
    MCP["protocol-mcp"]
  end
  subgraph Shells["ui.shell"]
    UC["ui-classic"]
    UP["ui-puml-plain"]
    UN["ui-notion"]
  end
  PG --> ID
  PG --> BL --> CT
  RD --> EV
  ID --> MCP
  CT --> MCP
  CT --> Shells
  RN --> Shells`,
  },
  {
    space: 'diagrams',
    slug: 'mermaid-sequence',
    title: 'Mermaid: UI Preview 15s Lease Sequence',
    mediaType: 'text/vnd.mermaid',
    metadata: { icon: '↔️', order: 2, parentSlug: 'diagrams/index', tags: ['mermaid'] },
    bodyText: `sequenceDiagram
  actor User
  participant Shell as Host Loader + Shadow Watchdog
  participant Kernel as LibreCollab Kernel
  participant SSE as protocol-events
  User->>Shell: Select ui-notion in switcher
  Shell->>Kernel: POST /api/kernel/ui/preview (15s)
  Kernel->>Kernel: Persist pendingUiRevert in state.json
  Kernel-->>SSE: Emit kernel:ui-changed (preview)
  Shell->>Shell: Mount ui-notion + show 15s bar
  alt User confirms
    User->>Shell: Click "Keep UI"
    Shell->>Kernel: POST /api/kernel/ui/confirm
    Kernel->>Kernel: Clear pendingUiRevert
  else Timeout expires
    Kernel->>Kernel: Auto-revert binding to previousPluginId
    Kernel-->>SSE: Emit kernel:ui-changed (reverted)
    Shell->>Shell: Remount previous UI
  end`,
  },
  {
    space: 'diagrams',
    slug: 'mermaid-er',
    title: 'Mermaid: Content Store ER Diagram',
    mediaType: 'text/vnd.mermaid',
    metadata: { icon: '🗄️', order: 3, parentSlug: 'diagrams/index', tags: ['mermaid'] },
    bodyText: `erDiagram
  LC_CONTENT_ITEMS ||--o{ LC_CONTENT_REVISIONS : has
  LC_CONTENT_ITEMS ||--o{ LC_CONTENT_LINKS : source
  LC_CONTENT_ITEMS ||--o{ LC_CONTENT_LINKS : target
  LC_CONTENT_ITEMS {
    text id PK
    text space
    text slug
    text title
    text media_type
    text body_text
    jsonb metadata
    int version
  }
  LC_CONTENT_REVISIONS {
    text id PK
    text item_id FK
    int version
    text author
    text note
  }
  LC_CONTENT_LINKS {
    text id PK
    text source_id FK
    text target_id FK
    text relation_type
  }`,
  },
  {
    space: 'diagrams',
    slug: 'mermaid-state',
    title: 'Mermaid: UI Trial Lease State Machine',
    mediaType: 'text/vnd.mermaid',
    metadata: { icon: '🔁', order: 4, parentSlug: 'diagrams/index', tags: ['mermaid'] },
    bodyText: `stateDiagram-v2
  [*] --> Stable
  Stable --> Previewing : POST /ui/preview (ttl=15s)
  Previewing --> Previewing : Chained preview (keeps original previousPluginId)
  Previewing --> Stable : POST /ui/confirm
  Previewing --> Reverting : Timeout / manual revert / boot recovery
  Reverting --> Stable : Restore previousPluginId`,
  },
  {
    space: 'diagrams',
    slug: 'mermaid-gantt',
    title: 'Mermaid: Platform Roadmap Gantt',
    mediaType: 'text/vnd.mermaid',
    metadata: { icon: '📅', order: 5, parentSlug: 'diagrams/index', tags: ['mermaid'] },
    bodyText: `gantt
  title LibreCollab Modular UI Rollout
  dateFormat YYYY-MM-DD
  section Kernel
    ui.shell capability & lease     :done, k1, 2026-12-20, 2d
    HTTP Range binary serving       :done, k2, 2026-12-21, 1d
  section UI Shells
    ui-classic extraction           :done, u1, 2026-12-21, 1d
    ui-puml-plain monochrome        :done, u2, 2026-12-22, 1d
    ui-notion nested workspace      :done, u3, 2026-12-22, 1d
  section Renderers & Seed
    HTML / Media / CSV renderers    :done, r1, 2026-12-22, 1d
    Live deploy & Playwright verify :active, r2, 2026-12-22, 1d`,
  },
  {
    space: 'diagrams',
    slug: 'mermaid-class',
    title: 'Mermaid: Kernel Class Diagram',
    mediaType: 'text/vnd.mermaid',
    metadata: { icon: '🧱', order: 6, parentSlug: 'diagrams/index', tags: ['mermaid'] },
    bodyText: `classDiagram
  class LibreCollabKernel {
    +start()
    +stop()
    +previewUi(pluginId, ttlSeconds)
    +confirmUi()
    +revertUi(reason)
    +getUiModules()
  }
  class PluginRegistry {
    +seedStdlib()
    +getPendingUiRevert()
    +setPendingUiRevert(state)
    +readFiles(id)
  }
  class CapabilityGraph {
    +resolve()
    +selectProvider(cap, bindings)
  }
  LibreCollabKernel --> PluginRegistry
  LibreCollabKernel --> CapabilityGraph`,
  },
  {
    space: 'diagrams',
    slug: 'puml-component',
    title: 'PlantUML: !theme plain Component Architecture',
    mediaType: 'text/vnd.plantuml',
    metadata: { icon: '◻️', order: 7, parentSlug: 'diagrams/index', tags: ['plantuml'] },
    bodyText: `@startuml
!theme plain
skinparam componentStyle rectangle

package "Browser" {
  [Bootstrap Loader] --> [Shadow Watchdog]
  [Bootstrap Loader] --> [ui.shell SPA]
}

package "LibreCollab Kernel" {
  [HTTP Router] --> [Plugin Host]
  [Plugin Host] --> [esbuild Compiler]
  [Plugin Host] --> [State Lease]
}

database "PostgreSQL" as PG
database "Redis" as RD

[ui.shell SPA] --> [HTTP Router] : REST / SSE
[Plugin Host] --> PG : content / auth
[Plugin Host] --> RD : events
@enduml`,
  },
  {
    space: 'diagrams',
    slug: 'puml-sequence',
    title: 'PlantUML: MCP Live Plugin Hot-Reload',
    mediaType: 'text/vnd.plantuml',
    metadata: { icon: '📡', order: 8, parentSlug: 'diagrams/index', tags: ['plantuml'] },
    bodyText: `@startuml
!theme plain
actor "AI Agent" as AI
participant "/mcp" as MCP
participant "Kernel" as K
participant "Browser" as B

AI -> MCP : plugin_update(id, source)
MCP -> K : updatePlugin(id, source)
K -> K : esbuild compile
alt valid bundle
  K -> K : swap fiber & reload dependents
  K -> B : SSE kernel:reconciled
  B -> B : reloadShellPlugins()
else compile/runtime error
  K -> K : rollback previous revision
  K --> MCP : error details
end
@enduml`,
  },
  {
    space: 'diagrams',
    slug: 'puml-usecase',
    title: 'PlantUML: Workspace Use Cases',
    mediaType: 'text/vnd.plantuml',
    metadata: { icon: '👤', order: 9, parentSlug: 'diagrams/index', tags: ['plantuml'] },
    bodyText: `@startuml
!theme plain
left to right direction
actor Human
actor "AI Agent" as Agent

rectangle "LibreCollab" {
  usecase "Edit multi-format docs" as UC1
  usecase "Preview UI shells (15s)" as UC2
  usecase "Run sandboxed HTML apps" as UC3
  usecase "Hot-load plugins via MCP" as UC4
  usecase "Manage RBAC & tokens" as UC5
}

Human --> UC1
Human --> UC2
Human --> UC3
Human --> UC5
Agent --> UC1
Agent --> UC4
@enduml`,
  },
  {
    space: 'diagrams',
    slug: 'puml-activity',
    title: 'PlantUML: Boot Recovery Flow',
    mediaType: 'text/vnd.plantuml',
    metadata: { icon: '⚙️', order: 10, parentSlug: 'diagrams/index', tags: ['plantuml'] },
    bodyText: `@startuml
!theme plain
start
:Load state.json;
if (pendingUiRevert exists?) then (yes)
  :Restore binding to previousPluginId;
  :Clear pendingUiRevert;
  :Log boot auto-revert;
else (no)
  :Keep persisted ui.shell binding;
endif
:Seed new stdlib plugins;
:Start HTTP & SSE server;
stop
@enduml`,
  },

  // === HTML LAB ===
  {
    space: 'html-lab',
    slug: 'index',
    title: 'Sandboxed HTML Lab',
    mediaType: 'text/markdown',
    metadata: { icon: '🧪', cover: 'violet', order: 1, tags: ['html', 'sandbox'] },
    bodyText: `# Sandboxed HTML Lab

Every subpage here is stored as \`text/html\` and rendered inside an opaque-origin \`<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">\` using \`srcdoc\` (**no \`allow-same-origin\`**).

Try toggling **Preview / Source**, adjusting height, or inspecting the iframe sandbox attribute in DevTools.
`,
  },
  {
    space: 'html-lab',
    slug: 'color-palette-studio',
    title: 'Color Palette & Contrast Studio',
    mediaType: 'text/html',
    metadata: { icon: '🎨', order: 1, parentSlug: 'html-lab/index', tags: ['html', 'color'] },
    bodyText: HTML_PALETTE_STUDIO,
  },
  {
    space: 'html-lab',
    slug: 'capability-latency-sim',
    title: 'Kernel Request Bus Simulation',
    mediaType: 'text/html',
    metadata: { icon: '⚡', order: 2, parentSlug: 'html-lab/index', tags: ['html', 'canvas'] },
    bodyText: HTML_LATENCY_SIM,
  },
  {
    space: 'html-lab',
    slug: 'pomodoro-focus-timer',
    title: 'Pomodoro Focus Timer',
    mediaType: 'text/html',
    metadata: { icon: '⏱️', order: 3, parentSlug: 'html-lab/index', tags: ['html', 'widget'] },
    bodyText: HTML_POMODORO,
  },
  {
    space: 'html-lab',
    slug: 'unit-converter-calc',
    title: 'CSS Typography & Unit Calculator',
    mediaType: 'text/html',
    metadata: { icon: '🧮', order: 4, parentSlug: 'html-lab/index', tags: ['html', 'css'] },
    bodyText: HTML_UNIT_CALC,
  },

  // === MEDIA ===
  {
    space: 'media',
    slug: 'index',
    title: 'Media Showcase',
    mediaType: 'text/markdown',
    metadata: { icon: '🎬', cover: 'ocean', order: 1, tags: ['media', 'video'] },
    bodyText: `# Media Showcase

Self-hosted H.264 MP4 video (\`yuv420p\`, faststart, AAC) served from \`/assets/plugins/renderer-media/files/demo.mp4\` with full HTTP \`Range\` (\`206 Partial Content\`) support for instant seeking.
`,
  },
  {
    space: 'media',
    slug: 'platform-demo-video',
    title: 'Platform Demo Video (Gallery JSON)',
    mediaType: 'text/vnd.librecollab.media+json',
    metadata: { icon: '▶️', order: 1, parentSlug: 'media/index', tags: ['video', 'mp4'] },
    bodyText: JSON.stringify(
      {
        title: 'LibreCollab Self-Hosted MP4 Demo',
        caption: 'H.264 yuv420p · faststart · HTTP 206 Range seeking',
        items: [
          {
            kind: 'video',
            src: '/assets/plugins/renderer-media/files/demo.mp4',
            poster: '/assets/plugins/renderer-media/files/demo-poster.png',
            title: 'Capability Kernel Demo Clip (6s)',
            caption: 'Self-hosted directly inside plugins/renderer-media/files/demo.mp4',
          },
        ],
      },
      null,
      2,
    ),
  },
  {
    space: 'media',
    slug: 'mp4-direct-player',
    title: 'Direct video/mp4 Content Item',
    mediaType: 'video/mp4',
    metadata: {
      icon: '🎞️',
      order: 2,
      parentSlug: 'media/index',
      url: '/assets/plugins/renderer-media/files/demo.mp4',
      poster: '/assets/plugins/renderer-media/files/demo-poster.png',
      caption: 'Rendered directly by video/mp4 handler using item.metadata.url',
      tags: ['video'],
    },
    bodyText: '/assets/plugins/renderer-media/files/demo.mp4',
  },
  {
    space: 'media',
    slug: 'mixed-media-gallery',
    title: 'Mixed Media Gallery',
    mediaType: 'text/vnd.librecollab.media+json',
    metadata: { icon: '🖼️', order: 3, parentSlug: 'media/index', tags: ['gallery'] },
    bodyText: JSON.stringify(
      {
        title: 'Mixed Self-Hosted Gallery',
        caption: 'Video + poster frame rendered side-by-side',
        items: [
          {
            kind: 'video',
            src: '/assets/plugins/renderer-media/files/demo.mp4',
            poster: '/assets/plugins/renderer-media/files/demo-poster.png',
            title: 'Demo Video',
            caption: 'Click play or scrub timeline',
            muted: true,
          },
          {
            kind: 'image',
            src: '/assets/plugins/renderer-media/files/demo-poster.png',
            alt: 'LibreCollab media demo poster frame',
            title: 'Poster Frame (PNG)',
            caption: 'Binary-safe plugin asset serving',
          },
        ],
      },
      null,
      2,
    ),
  },

  // === DATA ===
  {
    space: 'data',
    slug: 'index',
    title: 'Structured Data Space',
    mediaType: 'text/markdown',
    metadata: { icon: '📊', cover: 'forest', order: 1, tags: ['csv', 'json'] },
    bodyText: `# Structured Data Space

Interactive CSV datasets (filter, numeric-aware sort, Table/Source toggle, Download CSV) and validated JSON configuration documents.
`,
  },
  {
    space: 'data',
    slug: 'renderer-benchmarks',
    title: 'Renderer Benchmarks (CSV)',
    mediaType: 'text/csv',
    metadata: { icon: '📈', order: 1, parentSlug: 'data/index', tags: ['csv', 'perf'] },
    bodyText: `renderer,media_type,cold_ms,warm_ms,bundle_kb,sandboxed
renderer-markdown,text/markdown,12,2.4,38,no
renderer-mermaid,text/vnd.mermaid,94,18.2,640,strict
renderer-plantuml,text/vnd.plantuml,145,28.6,12,dompurify
renderer-html,text/html,19,4.1,9,srcdoc-opaque
renderer-media,text/vnd.librecollab.media+json,8,1.9,11,controls
renderer-csv,text/csv,7,1.4,10,no
renderer-json,application/json,4,0.8,3,no`,
  },
  {
    space: 'data',
    slug: 'ui-comparison-matrix',
    title: 'UI Shells Comparison Matrix (CSV)',
    mediaType: 'text/csv',
    metadata: { icon: '📋', order: 2, parentSlug: 'data/index', tags: ['csv', 'ui'] },
    bodyText: `ui_shell,aesthetic,nested_tree,quick_find,toc_outline,monochrome_diagrams,mobile_drawer
ui-classic,Neutral modular rail,No,Filter box,No,No,Stacked rail
ui-puml-plain,Strict !theme plain monochrome,ASCII tree,Filter box,No,Yes,Off-canvas drawer
ui-notion,Warm-neutral Notion docs,Yes (metadata.parentId),Ctrl+K modal,Yes (floating),No,Slide-over drawer`,
  },
  {
    space: 'data',
    slug: 'kernel-runtime-config',
    title: 'Kernel Runtime Config (JSON)',
    mediaType: 'application/json',
    metadata: { icon: '🧩', order: 3, parentSlug: 'data/index', tags: ['json', 'config'] },
    bodyText: JSON.stringify(
      {
        kernel: 'librecollab',
        version: '0.2.0',
        capabilities: {
          uiShell: {
            defaultProvider: 'ui-classic',
            leaseTtlSeconds: 15,
            crashAutoRevert: true,
            shadowDomWatchdog: true,
          },
          renderers: [
            'renderer-markdown',
            'renderer-mermaid',
            'renderer-plantuml',
            'renderer-html',
            'renderer-media',
            'renderer-csv',
            'renderer-json',
          ],
          mcp: { transport: 'streamable-http', endpoint: '/mcp' },
        },
      },
      null,
      2,
    ),
  },

  // === PLANNING ===
  {
    space: 'planning',
    slug: 'q1-roadmap-board',
    title: 'Modular UI Rollout Board',
    mediaType: 'application/vnd.librecollab.board+json',
    metadata: { icon: '📋', cover: 'paper', order: 1, tags: ['kanban', 'roadmap'] },
    bodyText: JSON.stringify(
      {
        columns: [
          {
            name: 'Backlog',
            cards: [
              'Collaborative CRDT cursors plugin',
              'PDF preview renderer plugin',
              'UI shell theme token customizer',
            ],
          },
          {
            name: 'In Progress',
            cards: [
              'Verify live Playwright checks across all 3 UIs',
              'Monitor HTTP Range video playback logs',
            ],
          },
          {
            name: 'Done',
            cards: [
              'ui.shell capability + 15s kernel lease',
              'Shadow DOM watchdog bar',
              'ui-classic, ui-puml-plain, ui-notion',
              'renderer-html, renderer-media, renderer-csv',
              'Idempotent 30+ page demo seed',
            ],
          },
        ],
      },
      null,
      2,
    ),
  },
  {
    space: 'planning',
    slug: 'release-checklist',
    title: 'Release Checklist',
    mediaType: 'text/markdown',
    metadata: { icon: '✅', order: 2, tags: ['release', 'qa'] },
    bodyText: `# Release Checklist

- [x] Preserve existing \`general/welcome\` and \`architecture/adr-0001-capability-kernel\` items
- [x] Confirm \`ui-classic\` is default provider when no explicit binding is set
- [x] Confirm \`renderer-html\` omits \`allow-same-origin\`
- [x] Confirm \`renderer-media\` streams \`demo.mp4\` with HTTP \`206 Partial Content\`
- [x] Confirm \`ui-puml-plain\` renders monochrome Mermaid diagrams in light & dark mode
- [x] Confirm \`ui-notion\` nested tree, \`Ctrl+K\` quick find, covers, and floating TOC
`,
  },
];

const SEED_LINKS = [
  ['general/getting-started', 'general/ui-shells-guide', 'documents'],
  ['general/ui-shells-guide', 'architecture/adr-0002-selectable-ui-shells', 'implements'],
  ['architecture/overview', 'diagrams/mermaid-flowchart', 'visualized-by'],
  ['architecture/adr-0003-sandboxed-html-iframes', 'html-lab/index', 'demonstrated-by'],
  ['architecture/adr-0004-http-range-media-streaming', 'media/platform-demo-video', 'demonstrated-by'],
  ['data/ui-comparison-matrix', 'general/ui-shells-guide', 'summarizes'],
];

async function run() {
  console.log(`Seeding LibreCollab at ${BASE_URL} ...`);
  await authenticate();
  await ensureMarketplacePlugins();

  const { json: listData } = await apiFetch('/api/content?workspace=experimenting');
  const byRef = new Map();
  for (const it of listData.items || []) {
    byRef.set(`${it.space}/${it.slug}`, it);
  }

  let created = 0;
  let updated = 0;
  let skipped = 0;

  // Pass 1: create or update items (without parentId yet if parent not created)
  for (const def of SEED_PAGES) {
    const ref = `${def.space}/${def.slug}`;
    if (PRESERVE_SLUGS.has(ref)) {
      console.log(`  [preserve] ${ref}`);
      skipped++;
      continue;
    }

    const { parentSlug, ...metaBase } = def.metadata || {};
    const existing = byRef.get(ref);
    if (!existing) {
      const { json } = await apiFetch('/api/content', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: 'experimenting',
          space: def.space,
          slug: def.slug,
          title: def.title,
          mediaType: def.mediaType,
          bodyText: def.bodyText,
          metadata: metaBase,
          note: 'Demo seed',
        }),
      });
      byRef.set(ref, json.item);
      created++;
      console.log(`  [create]   ${ref}`);
    } else {
      const expectedMeta = { ...(existing.metadata || {}), ...metaBase };
      const bodyDiff = existing.bodyText !== def.bodyText || existing.title !== def.title || existing.mediaType !== def.mediaType;
      const metaDiff = Object.keys(metaBase).some((k) => JSON.stringify(existing.metadata?.[k]) !== JSON.stringify(metaBase[k]));
      if (bodyDiff || metaDiff) {
        const { json } = await apiFetch(`/api/content/${encodeURIComponent(existing.id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: def.title,
            mediaType: def.mediaType,
            bodyText: def.bodyText,
            metadata: expectedMeta,
            expectedVersion: existing.version,
            note: 'Demo seed sync',
          }),
        });
        byRef.set(ref, json.item);
        updated++;
        console.log(`  [update]   ${ref}`);
      } else {
        skipped++;
      }
    }
  }

  // Pass 2: wire parentId references cleanly
  let wired = 0;
  for (const def of SEED_PAGES) {
    const parentSlug = def.metadata?.parentSlug;
    if (!parentSlug) continue;
    const item = byRef.get(`${def.space}/${def.slug}`);
    const parent = byRef.get(parentSlug);
    if (!item || !parent) continue;
    if (item.metadata?.parentId === parent.id) continue;
    const nextMeta = { ...(item.metadata || {}), parentId: parent.id };
    const { json } = await apiFetch(`/api/content/${encodeURIComponent(item.id)}`, {
      method: 'PUT',
      body: JSON.stringify({
        metadata: nextMeta,
        expectedVersion: item.version,
        note: 'Link parent page',
      }),
    });
    byRef.set(`${def.space}/${def.slug}`, json.item);
    wired++;
  }

  // Pass 3: cross-page links (ON CONFLICT idempotent on server)
  let linked = 0;
  for (const [srcRef, tgtRef, rel] of SEED_LINKS) {
    const src = byRef.get(srcRef);
    const tgt = byRef.get(tgtRef);
    if (!src || !tgt) continue;
    try {
      await apiFetch(`/api/content/${encodeURIComponent(src.id)}/links`, {
        method: 'POST',
        body: JSON.stringify({ targetId: tgt.id, relationType: rel }),
      });
      linked++;
    } catch {
      // ignore if link plugin/route unavailable
    }
  }

  console.log(`\nDone! created=${created} updated=${updated} unchanged/preserved=${skipped} parents_wired=${wired} links=${linked} total_tracked=${byRef.size}`);
}

run().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
