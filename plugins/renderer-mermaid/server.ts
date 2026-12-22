export function apply(_ctx: unknown, host: any) {
  const registry = host.require('protocol.renderer');
  const dispose = registry.register({
    mediaType: 'text/vnd.mermaid',
    label: 'Mermaid Diagram',
    pluginId: host.pluginId,
    extension: 'mmd',
    template: 'flowchart TD\n  A["Human"] --> B["LibreCollab"]\n  C["AI Agent (MCP)"] --> B\n',
  });
  host.effect(dispose);
}
