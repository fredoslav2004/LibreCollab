export function apply(_ctx: unknown, host: any) {
  const registry = host.require('protocol.renderer');
  const dispose = registry.register({
    mediaType: 'text/markdown',
    label: 'Markdown',
    pluginId: host.pluginId,
    extension: 'md',
    template: '# Title\n\nWrite content in Markdown or embed fenced diagrams.\n',
  });
  host.effect(dispose);
}
