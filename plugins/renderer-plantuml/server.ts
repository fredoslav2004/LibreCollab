import plantumlEncoder from 'plantuml-encoder';

export function apply(_ctx: unknown, host: any) {
  const registry = host.require('protocol.renderer');
  const dispose = registry.register({
    mediaType: 'text/vnd.plantuml',
    label: 'PlantUML Diagram',
    pluginId: host.pluginId,
    extension: 'puml',
    template: '@startuml\nactor Human\nparticipant "LibreCollab" as LC\nparticipant "AI Agent" as AI\n\nHuman -> LC: Install plugin\nAI -> LC: MCP plugin_create\n@enduml\n',
  });
  host.effect(dispose);

  const serverBase = String(
    host.config.serverUrl || host.env.PLANTUML_SERVER || 'https://www.plantuml.com/plantuml',
  ).replace(/\/+$/, '');

  host.route('POST', '/api/plantuml/svg', async (c: any) => {
    const body = (await c.req.json()) as { source?: string };
    const source = String(body.source || '').trim();
    if (!source) return c.json({ error: 'Empty PlantUML source' }, 400);
    const encoded = plantumlEncoder.encode(source);
    const url = `${serverBase}/svg/${encoded}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        return c.json({ error: `PlantUML server returned ${res.status}`, url }, 502);
      }
      const svg = await res.text();
      return c.json({ svg, url });
    } catch (err) {
      return c.json(
        { error: `PlantUML server unreachable: ${err instanceof Error ? err.message : String(err)}`, url },
        502,
      );
    }
  });

  host.log.info(`PlantUML renderer configured (${serverBase})`);
}
