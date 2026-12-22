export function apply(_ctx: unknown, host: any) {
  const registry = host.require('protocol.renderer');
  const d1 = registry.register({
    mediaType: 'text/html',
    label: 'HTML (Sandboxed)',
    pluginId: host.pluginId,
    extension: 'html',
    template:
      '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <style>\n    body { font-family: system-ui, sans-serif; padding: 20px; margin: 0; color: #161a20; background: #ffffff; }\n    button { padding: 8px 14px; font: inherit; cursor: pointer; }\n  </style>\n</head>\n<body>\n  <h2>Interactive Sandbox</h2>\n  <button id="btn">Clicked 0 times</button>\n  <script>\n    let n = 0;\n    document.getElementById("btn").addEventListener("click", (e) => {\n      e.target.textContent = "Clicked " + (++n) + " times";\n    });\n  </script>\n</body>\n</html>\n',
  });
  const d2 = registry.register({
    mediaType: 'text/vnd.librecollab.widget+html',
    label: 'HTML Widget (Sandboxed)',
    pluginId: host.pluginId,
    extension: 'widget.html',
    template: '<div style="padding:16px;font-family:system-ui">Hello from a sandboxed widget!</div>\n',
  });
  host.effect(() => {
    d1();
    d2();
  });
}
