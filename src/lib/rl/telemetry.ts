// ============================================================
// AGENTIC OS GRID — Telemetry Pipeline
// Pushes telemetry events to tenant-isolated Redis Streams
// for async RL processing by the QStash worker.
// ============================================================

import type { MultiTenantTelemetryEvent } from "@/lib/types";
import { REDIS_KEYS } from "@/lib/config";
import { redis } from "@/lib/db/redis";

/**
 * Push a telemetry event to the appropriate tenant stream.
 * This is fire-and-forget — called via waitUntil or non-blocking.
 */
export async function pushTelemetryEvent(
  event: MultiTenantTelemetryEvent
): Promise<void> {
  if (!event.org_id) {
    event.org_id = "default";
  }
  if (!event.environment) {
    event.environment = "dev";
  }

  // Dynamic stream routing: tenant-isolated stream
  const streamKey = REDIS_KEYS.tenantStream(event.org_id, event.environment);

  try {
    await redis.xadd(streamKey, "*", "data", JSON.stringify(event));

    // Register active stream for workers to discover
    await redis.sadd(REDIS_KEYS.activeOrgStreams, streamKey);
  } catch (error) {
    console.error("[Telemetry] Failed to push event:", error);
  }
}

/**
 * Get the list of active tenant streams.
 */
export async function getActiveStreams(): Promise<string[]> {
  try {
    return (await redis.smembers(REDIS_KEYS.activeOrgStreams)) || [];
  } catch {
    return [];
  }
}
