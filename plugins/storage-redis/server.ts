import { Redis } from 'ioredis';

export interface RedisService {
  readonly client: Redis;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string, handler: (message: string, channel: string) => void): Promise<() => Promise<void>>;
  ping(): Promise<string>;
}

export async function apply(_ctx: unknown, host: any) {
  const url = (host.config.url as string | undefined) || host.env.REDIS_URL;
  if (!url) {
    throw new Error('REDIS_URL is not configured for storage-redis');
  }

  const client = new Redis(url, {
    maxRetriesPerRequest: 3,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 300, 2000),
  });
  const sub = new Redis(url, {
    maxRetriesPerRequest: 3,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 300, 2000),
  });

  client.on('error', (err) => host.log.warn(`Redis client error: ${err.message}`));
  sub.on('error', (err) => host.log.warn(`Redis sub error: ${err.message}`));

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      await client.connect();
      await sub.connect();
      await client.ping();
      lastErr = undefined;
      break;
    } catch (err) {
      lastErr = err;
      client.disconnect();
      sub.disconnect();
      host.log.warn(`Waiting for Redis (attempt ${attempt}/10)...`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  if (lastErr) {
    throw new Error(`Redis connection failed: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
  }

  const handlers = new Map<string, Set<(message: string, channel: string) => void>>();
  sub.on('message', (channel, message) => {
    const set = handlers.get(channel);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(message, channel);
      } catch (err) {
        host.log.warn(`Redis handler error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  });

  const service: RedisService = {
    client,
    get: (key) => client.get(key),
    set: async (key, value, ttlSeconds) => {
      if (ttlSeconds && ttlSeconds > 0) {
        await client.set(key, value, 'EX', ttlSeconds);
      } else {
        await client.set(key, value);
      }
    },
    del: async (key) => {
      await client.del(key);
    },
    publish: (channel, message) => client.publish(channel, message),
    subscribe: async (channel, handler) => {
      let set = handlers.get(channel);
      if (!set) {
        set = new Set();
        handlers.set(channel, set);
        await sub.subscribe(channel);
      }
      set.add(handler);
      return async () => {
        const current = handlers.get(channel);
        if (!current) return;
        current.delete(handler);
        if (current.size === 0) {
          handlers.delete(channel);
          await sub.unsubscribe(channel).catch(() => undefined);
        }
      };
    },
    ping: () => client.ping(),
  };

  host.provide('storage.redis', service);
  host.effect(async () => {
    handlers.clear();
    await Promise.allSettled([sub.quit(), client.quit()]);
  });
  host.log.info('Connected to Redis');
}
