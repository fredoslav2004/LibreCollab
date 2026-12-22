# LibreCollab

A minimal, self-hostable **pure capability kernel** for human and AI collaboration — powered by [Cordis](https://github.com/cordisjs/cordis) (MIT), Hono (MIT), `@modelcontextprotocol/sdk` (MIT), `esbuild` (MIT), PostgreSQL, and Redis.

Instead of locking teams into rigid Confluence/Notion/Jira schemas or closed formats, LibreCollab keeps the core intentionally bare: plugin lifecycle, semver capability dependency injection (`provides` / `requires`), dynamic HTTP routing, on-the-fly TypeScript/ESM compilation, and a minimal framework-free web shell. Everything else—storage adapters, identity, RBAC roles, format-agnostic content storage, renderers, pages, diagrams, and the MCP server—is a hot-swappable plugin editable at runtime with zero container rebuilds.

## Quick start (Docker Compose / Coolify)

```bash
cp .env.example .env
docker compose up --build
```

In **Coolify**, deploy this repository as a **Docker Compose** resource using `docker-compose.yml`, point your domain (e.g. `https://collab.example.com`) at the `app` service on port `3000`, and set:

- `PUBLIC_URL=https://collab.example.com`
- `POSTGRES_PASSWORD=<strong secret>`
- `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` (or leave blank to initialize through the browser on first visit)
- Optional `BOOTSTRAP_API_TOKEN=<random 32+ char token>` to seed an initial MCP bearer token headlessly

## Standard library plugins

| Layer | Plugin | Provides | Requires |
| --- | --- | --- | --- |
| Storage | `storage-postgres` | `storage.postgres` | — |
| Storage | `storage-redis` | `storage.redis` | — |
| Storage | `storage-blob` | `storage.blob` | `storage.postgres` |
| Protocol | `protocol-events` | `protocol.events` | `storage.redis` |
| Protocol | `protocol-identity` | `protocol.identity` | `storage.postgres` |
| Protocol | `protocol-roles` | `protocol.roles` | `storage.postgres`, `protocol.identity` |
| Protocol | `protocol-content` | `protocol.content` | `storage.postgres`, `storage.blob` (opt: `events`, `identity`) |
| Protocol | `protocol-renderer` | `protocol.renderer` | — |
| AI / MCP | `protocol-mcp` | `protocol.mcp` | `protocol.identity` |
| Renderer | `renderer-markdown` | `renderer.markdown` | `protocol.renderer` |
| Renderer | `renderer-mermaid` | `renderer.mermaid` | `protocol.renderer` |
| Renderer | `renderer-plantuml` | `renderer.plantuml` | `protocol.renderer` |
| App | `plugin-pages` | `app.pages` | `protocol.content`, `protocol.renderer` (opt: `protocol.mcp`) |
| Admin | `plugin-marketplace` | `ui.marketplace` | `protocol.identity` |
| Admin | `plugin-admin-users` | `ui.admin-users` | `protocol.identity` (opt: `protocol.roles`) |

Optional Marketplace recipes in `marketplace/catalog.json` include `renderer-json`, `adr-records` (`application/vnd.librecollab.adr+json`), and `kanban-board` (`application/vnd.librecollab.board+json`).

## MCP Integration

`protocol-mcp` exposes a stateless Streamable HTTP MCP server at `POST /mcp` using `Authorization: Bearer <token>`.

Built-in tools include `kernel_status`, `capability_list`, `capability_set_binding`, `plugin_list`, `plugin_get`, `plugin_create`, `plugin_update`, `plugin_enable`, `plugin_disable`, `plugin_reload`, `plugin_delete`, `plugin_dependency_graph`, `kernel_logs`, `marketplace_list`, and `marketplace_install`. Other plugins dynamically register additional tools (such as `content_list`, `content_get`, `content_create`, `content_update`, `content_delete`, `content_revisions`, `content_link`).

## License

MIT
