# Deployment & Split Environments

LibreCollab is designed to run cleanly as two completely isolated environments plus the external Demo Ops App connector target.

## Environments

| Domain | Compose file | Purpose | Initial plugins | Demo seed |
| --- | --- | --- | --- | --- |
| `collab.eduardfekete.com` | `docker-compose.yml` | Real/production workspace | Minimal essential core only (`ENABLE_ALL_STDLIB=false`); guided Setup Wizard runs after owner signup | Off (`AUTO_SEED_DEMO=false`) |
| `experimenting.collab.eduardfekete.com` | `docker-compose.experimenting.yml` (`app` service) | Rolling sandbox / preview | All bundled core plugins + Demo Ops App connector (`ENABLE_ALL_STDLIB=true`) | Always injected on startup (`AUTO_SEED_DEMO=true`) |
| `demo-app.experimenting.collab.eduardfekete.com` | `docker-compose.experimenting.yml` (`demo-app` service) | Simulated external company backend | Standalone Node server (`demo-app/server.mjs`) | Built-in sample tasks/flags/incidents |

## Coolify setup

### 1. Real instance (`collab.eduardfekete.com`)
- Resource type: **Docker Compose** using `docker-compose.yml`.
- Domain: `https://collab.eduardfekete.com` → `app:3000`.
- Env vars:
  - `PUBLIC_URL=https://collab.eduardfekete.com`
  - `ENABLE_ALL_STDLIB=false`
  - `AUTO_SEED_DEMO=false`
  - `POSTGRES_PASSWORD=<strong secret>`
- To start completely fresh (nuke existing data on the host):
  ```bash
  docker compose -f docker-compose.yml down -v
  docker compose -f docker-compose.yml up -d --build
  ```

### 2. Experimenting instance (`experimenting.collab.eduardfekete.com`) + Demo App (`demo-app.experimenting.collab.eduardfekete.com`)
- Resource type: **Docker Compose** using `docker-compose.experimenting.yml`.
- Domains:
  - `https://experimenting.collab.eduardfekete.com` → `app:3000`
  - `https://demo-app.experimenting.collab.eduardfekete.com` → `demo-app:4000`
- Env vars:
  - `PUBLIC_URL=https://experimenting.collab.eduardfekete.com`
  - `DEMO_APP_WEBHOOK_SECRET=<strong shared secret>`
  - `DEMO_APP_API_KEY=<optional shared API key>`
  - `POSTGRES_PASSWORD=<strong secret>`
  - `ADMIN_PASSWORD=<strong password for seeded experimenting admin>`

## How the Demo App connector works
`plugins/connector-demo-app` demonstrates five backend integration patterns:
1. **Authenticated REST proxy** (`GET /api/connectors/demo-app/overview`)
2. **Outbound actions** (`POST /api/connectors/demo-app/tasks`, `POST /api/connectors/demo-app/flags/:id/toggle`)
3. **HMAC-SHA256 verified bidirectional webhooks** (`POST /api/connectors/demo-app/webhook`)
4. **Runtime config updates** (`POST /api/connectors/demo-app/config`)
5. **MCP tools for AI agents** (`demoapp_health`, `demoapp_list_tasks`, `demoapp_create_task`, `demoapp_toggle_flag`)
