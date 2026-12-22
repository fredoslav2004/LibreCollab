export function apply(_ctx: unknown, host: any) {
  const registry = host.require('protocol.renderer');
  const dispose = registry.register({
    mediaType: 'text/csv',
    label: 'CSV Table',
    pluginId: host.pluginId,
    extension: 'csv',
    template: 'name,category,latency_ms,notes\nclassic,ui,12,Default baseline shell\npuml-plain,ui,8,Monochrome monospace shell\nnotion,ui,15,Nested tree & TOC shell\n',
  });
  host.effect(dispose);
}
