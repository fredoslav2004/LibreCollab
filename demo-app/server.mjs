import crypto from 'node:crypto';
import http from 'node:http';
import { URL } from 'node:url';

const PORT = Number(process.env.PORT ?? '4000');
const HOST = process.env.HOST ?? '0.0.0.0';
const API_KEY = process.env.DEMO_APP_API_KEY ?? '';
const COLLAB_URL = (process.env.COLLAB_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? 'dev-webhook-secret';
const WEBHOOK_TARGET = process.env.COLLAB_WEBHOOK_URL ?? `${COLLAB_URL}/api/connectors/demo-app/webhook`;

export function createDemoAppState() {
  return {
    service: 'LibreCollab Demo Ops App',
    startedAt: new Date().toISOString(),
    tasks: [
      { id: 't-101', title: 'Rotate staging API keys', status: 'open', assignee: 'eduard', updatedAt: new Date().toISOString() },
      { id: 't-102', title: 'Verify webhook retry backoff', status: 'in_progress', assignee: 'agent-bot', updatedAt: new Date().toISOString() },
      { id: 't-103', title: 'Promote release v0.2 to experimenting', status: 'done', assignee: 'ci', updatedAt: new Date().toISOString() },
    ],
    flags: [
      { id: 'ai-autopilot', label: 'AI Autopilot Actions', enabled: true, updatedAt: new Date().toISOString() },
      { id: 'strict-pinning', label: 'Strict GitHub SHA Pinning', enabled: true, updatedAt: new Date().toISOString() },
      { id: 'beta-graph', label: 'Experimental Graph Renderer', enabled: false, updatedAt: new Date().toISOString() },
    ],
    incidents: [
      { id: 'inc-1', severity: 'low', title: 'Elevated PlantUML render latency (320ms)', status: 'monitoring', updatedAt: new Date().toISOString() },
    ],
    webhookLog: [],
  };
}

export function signWebhook(payload, secret = WEBHOOK_SECRET) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

async function emitWebhook(state, event, data) {
  const body = JSON.stringify({
    event,
    source: 'demo-app',
    ts: new Date().toISOString(),
    data,
  });
  const sig = signWebhook(body);
  const entry = { ts: new Date().toISOString(), event, target: WEBHOOK_TARGET, ok: false, status: 0 };
  state.webhookLog.unshift(entry);
  if (state.webhookLog.length > 30) state.webhookLog.length = 30;
  try {
    const res = await fetch(WEBHOOK_TARGET, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-DemoApp-Signature': sig,
        'X-DemoApp-Event': event,
      },
      body,
      signal: AbortSignal.timeout(4000),
    });
    entry.ok = res.ok;
    entry.status = res.status;
  } catch (err) {
    entry.error = err instanceof Error ? err.message : String(err);
  }
  return entry;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  });
  res.end(body);
}

function checkAuth(req) {
  if (!API_KEY) return true;
  const xKey = req.headers['x-api-key'];
  const auth = req.headers.authorization;
  if (xKey === API_KEY) return true;
  if (auth === `Bearer ${API_KEY}`) return true;
  return false;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function renderHtml(state) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>LibreCollab Demo Ops App</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 920px; margin: 0 auto; padding: 28px 18px; background: #0f172a; color: #e2e8f0; }
  h1, h2 { margin: 0 0 10px; }
  .muted { color: #94a3b8; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; margin: 18px 0; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 14px; }
  .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid #334155; }
  .row:last-child { border-bottom: 0; }
  button { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 6px 12px; cursor: pointer; font-weight: 600; }
  button.sec { background: #334155; }
  input { background: #0f172a; color: #e2e8f0; border: 1px solid #475569; border-radius: 6px; padding: 6px 10px; }
  .tag { font-size: 11px; padding: 2px 8px; border-radius: 99px; background: #334155; }
  .ok { background: #14532d; color: #86efac; }
  .off { background: #451a03; color: #fdba74; }
</style>
</head>
<body>
  <h1>Demo Ops App</h1>
  <p class="muted">External backend connected bidirectionally to LibreCollab at <code>${esc(COLLAB_URL)}</code>. Changes here fire signed webhooks to LibreCollab, and LibreCollab's <code>connector-demo-app</code> plugin manages this app via REST &amp; MCP.</p>
  <div class="grid">
    <div class="card">
      <h2>Tasks (${state.tasks.length})</h2>
      <form id="task-form" style="display:flex;gap:8px;margin-bottom:10px">
        <input name="title" placeholder="New task title" required style="flex:1" />
        <button type="submit">Add</button>
      </form>
      <div id="tasks">${state.tasks.map((t) => `<div class="row"><span>${esc(t.title)}</span><span class="tag">${esc(t.status)}</span></div>`).join('')}</div>
    </div>
    <div class="card">
      <h2>Feature Flags</h2>
      <div id="flags">${state.flags.map((f) => `<div class="row"><span>${esc(f.label)}</span><button class="sec" data-flag="${esc(f.id)}">${f.enabled ? 'ON' : 'OFF'}</button></div>`).join('')}</div>
    </div>
  </div>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h2>Recent Webhooks to LibreCollab</h2>
      <button id="ping-btn" class="sec">Send test webhook</button>
    </div>
    <pre style="font-size:12px;overflow:auto;color:#cbd5e1">${esc(JSON.stringify(state.webhookLog.slice(0, 8), null, 2))}</pre>
  </div>
  <script>
    document.getElementById('task-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = new FormData(e.target).get('title');
      await fetch('/api/tasks', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ title }) });
      location.reload();
    });
    document.querySelectorAll('[data-flag]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await fetch('/api/flags/' + encodeURIComponent(btn.dataset.flag) + '/toggle', { method: 'POST' });
        location.reload();
      });
    });
    document.getElementById('ping-btn').addEventListener('click', async () => {
      await fetch('/api/webhooks/test', { method: 'POST' });
      location.reload();
    });
  </script>
</body>
</html>`;
}

export function createDemoAppServer(state = createDemoAppState()) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    if (pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml(state));
      return;
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, service: state.service, collabUrl: COLLAB_URL, uptimeSeconds: Math.floor(process.uptime()) });
      return;
    }

    if (!checkAuth(req)) {
      sendJson(res, 401, { error: 'Invalid or missing API key' });
      return;
    }

    if (pathname === '/api/overview' && req.method === 'GET') {
      sendJson(res, 200, {
        service: state.service,
        collabUrl: COLLAB_URL,
        tasks: state.tasks,
        flags: state.flags,
        incidents: state.incidents,
        webhookLog: state.webhookLog.slice(0, 15),
      });
      return;
    }

    if (pathname === '/api/tasks' && req.method === 'GET') {
      sendJson(res, 200, { tasks: state.tasks });
      return;
    }

    if (pathname === '/api/tasks' && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const title = String(body.title || '').trim();
      if (!title) {
        sendJson(res, 400, { error: 'title is required' });
        return;
      }
      const task = {
        id: `t-${Date.now().toString(36)}`,
        title,
        status: String(body.status || 'open'),
        assignee: String(body.assignee || 'unassigned'),
        updatedAt: new Date().toISOString(),
      };
      state.tasks.unshift(task);
      const webhook = await emitWebhook(state, 'task.created', task);
      sendJson(res, 201, { task, webhook });
      return;
    }

    const flagMatch = /^\/api\/flags\/([^/]+)\/toggle$/.exec(pathname);
    if (flagMatch && req.method === 'POST') {
      const flag = state.flags.find((f) => f.id === decodeURIComponent(flagMatch[1]));
      if (!flag) {
        sendJson(res, 404, { error: 'Flag not found' });
        return;
      }
      flag.enabled = !flag.enabled;
      flag.updatedAt = new Date().toISOString();
      const webhook = await emitWebhook(state, 'flag.toggled', flag);
      sendJson(res, 200, { flag, webhook });
      return;
    }

    if (pathname === '/api/webhooks/test' && req.method === 'POST') {
      const webhook = await emitWebhook(state, 'ping', { message: 'Hello from Demo Ops App!' });
      sendJson(res, 200, { ok: true, webhook });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createDemoAppServer();
  server.listen(PORT, HOST, () => {
    console.log(`LibreCollab Demo Ops App listening on http://${HOST}:${PORT} (collab: ${COLLAB_URL})`);
  });
}
