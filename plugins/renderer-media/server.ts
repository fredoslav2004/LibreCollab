export function apply(_ctx: unknown, host: any) {
  const registry = host.require('protocol.renderer');
  const d1 = registry.register({
    mediaType: 'text/vnd.librecollab.media+json',
    label: 'Media Gallery / Video',
    pluginId: host.pluginId,
    extension: 'media.json',
    template: JSON.stringify(
      {
        title: 'Self-Hosted Demo Video',
        caption: 'H.264 MP4 served with HTTP Range requests.',
        items: [
          {
            kind: 'video',
            title: 'LibreCollab Media Demo',
            src: '/assets/plugins/renderer-media/files/demo.mp4',
            poster: '/assets/plugins/renderer-media/files/demo-poster.png',
            caption: '6-second generated demo clip',
          },
        ],
      },
      null,
      2,
    ),
  });
  const d2 = registry.register({
    mediaType: 'video/mp4',
    label: 'Video (MP4)',
    pluginId: host.pluginId,
    extension: 'mp4.url',
    template: '/assets/plugins/renderer-media/files/demo.mp4\n',
  });
  host.effect(() => {
    d1();
    d2();
  });
}
