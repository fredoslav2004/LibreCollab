const CHANNEL = 'librecollab:events';

export async function apply(_ctx: unknown, host: any) {
  const redis = host.require('storage.redis');
  const listeners = new Map<string, Set<(payload: any) => void>>();
  const sseClients = new Set<(event: string, data: unknown) => void>();

  const unsubscribeRedis = await redis.subscribe(CHANNEL, (raw: string) => {
    try {
      const msg = JSON.parse(raw) as { topic: string; payload: unknown; ts: string };
      for (const fn of listeners.get(msg.topic) ?? []) {
        fn(msg.payload);
      }
      for (const fn of listeners.get('*') ?? []) {
        fn(msg);
      }
      for (const send of sseClients) {
        send(msg.topic, msg.payload);
      }
    } catch {
      // ignore malformed messages
    }
  });

  const service = {
    async publish(topic: string, payload: unknown): Promise<void> {
      const msg = JSON.stringify({ topic, payload, ts: new Date().toISOString() });
      await redis.publish(CHANNEL, msg);
    },
    subscribe(topic: string, fn: (payload: any) => void): () => void {
      const set = listeners.get(topic) ?? new Set();
      set.add(fn);
      listeners.set(topic, set);
      return () => {
        set.delete(fn);
      };
    },
  };

  host.provide('protocol.events', service);

  // Also forward kernel reconcile and UI shell switch events to live browsers
  host.on('kernel:reconciled', (payload: unknown) => {
    for (const send of sseClients) send('kernel:reconciled', payload);
  });
  host.on('kernel:ui-changed', (payload: unknown) => {
    for (const send of sseClients) send('kernel:ui-changed', payload);
  });

  host.route('GET', '/api/events/stream', async (c: any) => {
    const guard = host.kernel.getAuthGuard();
    if (guard) {
      const p = await guard.authenticate(c.req.raw);
      if (!p) return c.json({ error: 'Authentication required' }, 401);
    }

    const encoder = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream({
      start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          } catch {
            cleanup();
          }
        };
        const heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(`: ping\n\n`));
          } catch {
            cleanup();
          }
        }, 20000);
        sseClients.add(send);
        send('connected', { ts: new Date().toISOString() });
        cleanup = () => {
          clearInterval(heartbeat);
          sseClients.delete(send);
          try {
            controller.close();
          } catch {
            // already closed
          }
        };
        c.req.raw.signal?.addEventListener('abort', cleanup);
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  host.effect(async () => {
    await unsubscribeRedis();
    listeners.clear();
    sseClients.clear();
  });

  host.log.info('Realtime event bus ready');
}
