// ============================================================
// AGENTIC OS GRID — Redis Client (Upstash REST)
// Used for: Q-Tables, STM, Telemetry Streams, Circuit State
// ============================================================

import { Redis } from "@upstash/redis";

let _redis: Redis | null = null;

export function getRedis(): Redis {
  if (!_redis) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;

    if (!url || !token) {
      throw new Error(
        "Missing UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN environment variables"
      );
    }

    _redis = new Redis({ url, token });
  }

  return _redis;
}

/** Convenience export for direct usage */
export const redis = getRedis();
