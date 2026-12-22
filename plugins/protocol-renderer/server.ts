export interface RendererDescriptor {
  mediaType: string;
  label: string;
  pluginId: string;
  extension?: string;
  template?: string;
}

export async function apply(_ctx: unknown, host: any) {
  const mediaTypes = new Map<string, RendererDescriptor>();

  const service = {
    register(desc: RendererDescriptor): () => void {
      mediaTypes.set(desc.mediaType, desc);
      return () => {
        if (mediaTypes.get(desc.mediaType)?.pluginId === desc.pluginId) {
          mediaTypes.delete(desc.mediaType);
        }
      };
    },
    list(): RendererDescriptor[] {
      return [...mediaTypes.values()].sort((a, b) => a.mediaType.localeCompare(b.mediaType));
    },
  };

  host.provide('protocol.renderer', service);

  host.route('GET', '/api/renderers', (c: any) => {
    return c.json({ renderers: service.list() });
  });

  host.log.info('Media-type renderer registry ready');
}
