import Redis from "ioredis";
import { env } from "./env";

interface RedisConnectionOptions {
  maxRetriesPerRequest?: number | null;
  enableOfflineQueue?: boolean;
  lazyConnect?: boolean;
  enableReadyCheck?: boolean;
}

function errorCode(error: Error): string {
  return (error as Error & { code?: string }).code || "ERROR";
}

function targetLabel(): string {
  const url = new URL(env.redisUrl);
  const port = url.port || (url.protocol === "rediss:" ? "6380" : "6379");
  const db = url.pathname.replace(/^\//, "") || "0";
  return `${url.protocol}//${url.hostname}:${port}/${db}`;
}

export function createRedisConnection(options: RedisConnectionOptions = {}): Redis {
  return new Redis(env.redisUrl, {
    connectTimeout: 5000,
    commandTimeout: 5000,
    enableReadyCheck: options.enableReadyCheck ?? true,
    maxRetriesPerRequest: options.maxRetriesPerRequest ?? 1,
    enableOfflineQueue: options.enableOfflineQueue ?? true,
    lazyConnect: options.lazyConnect ?? true,
    retryStrategy: (times) => Math.min(50 * 2 ** (times - 1), 3000),
    reconnectOnError: (error) => !/READONLY/i.test(error.message),
  });
}

export function createWorkerRedisConnection(): Redis {
  return createRedisConnection({
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

let sharedClient: Redis | null = null;
let connectPromise: Promise<void> | null = null;

export function getRedisClient(): Redis {
  if (!sharedClient) {
    sharedClient = createRedisConnection({ lazyConnect: true });
    sharedClient.on("error", (error) => {
      console.error("[redis] error", errorCode(error));
    });
    sharedClient.on("ready", () => {
      console.log(`[redis] ready ${targetLabel()}`);
    });
    sharedClient.on("reconnecting", (attempt: number) => {
      console.warn(`[redis] reconnecting attempt=${attempt}`);
    });
    sharedClient.on("end", () => {
      console.warn("[redis] connection ended");
    });
  }
  return sharedClient;
}

export async function connectRedis(): Promise<void> {
  const client = getRedisClient();
  if (client.status === "ready") return;
  if (connectPromise) return connectPromise;

  connectPromise = client
    .connect()
    .then(() => undefined)
    .catch((error: Error) => {
      connectPromise = null;
      throw new Error(`Redis connection failed: ${errorCode(error)}`);
    });

  return connectPromise;
}

export async function disconnectRedis(): Promise<void> {
  const client = sharedClient;
  sharedClient = null;
  connectPromise = null;
  if (!client) return;

  try {
    if (client.status === "ready") {
      await client.quit();
    } else {
      client.disconnect();
    }
  } catch {
    client.disconnect();
  }
}

export function isRedisReady(): boolean {
  return sharedClient?.status === "ready";
}

export function getRedisStatus(): string {
  return sharedClient?.status ?? "not-initialized";
}