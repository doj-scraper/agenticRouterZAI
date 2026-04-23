// ============================================================
// AGENTIC OS GRID — RL Worker Service
// Processes telemetry events from Redis Streams,
// computes sanitized rewards, updates Q-tables.
// Runs on port 3003.
// ============================================================

import { Redis } from "@upstash/redis";
import http from "http";

// --- Configuration ---
const PORT = 3003;
const BATCH_SIZE = 50;
const LEARNING_RATE = 0.1;
const META_LEARNING_RATE = 0.05;
const POLICY_VERSION = process.env.GRID_POLICY_VERSION || "v1.1";
const REWARD_QUALITY_FLOOR = 0.4;
const REWARD_BOUNDS = { min: -1.0, max: 1.0 };

// --- Redis Client ---
const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

// --- Types ---
interface TelemetryEvent {
  trace_id: string;
  org_id: string;
  environment: string;
  timestamp: number;
  policy_version: string;
  state: { task_type: string; complexity: number; tokenEstimate: number };
  action: { provider_id: string; model: string; isExploration: boolean };
  execution: {
    latencyMs: number;
    cost: number;
    tokensIn: number;
    tokensOut: number;
    status: string;
    qualityScore?: number;
  };
  reward: { totalScore: number | null };
}

/**
 * Sanitize reward using the Governor pattern.
 */
function sanitizeReward(event: TelemetryEvent): number {
  const quality = event.execution.qualityScore || (event.execution.status === "success" ? 0.7 : 0.1);
  const failed = event.execution.status !== "success";

  if (quality < REWARD_QUALITY_FLOOR || failed) {
    return REWARD_BOUNDS.min;
  }

  const latencyNorm = Math.min(1, event.execution.latencyMs / 5000);
  const costNorm = Math.min(1, event.execution.cost / 0.10);

  const rawReward = quality * 1.0 - latencyNorm * 0.3 - costNorm * 0.2;
  const clipped = Math.max(REWARD_BOUNDS.min, Math.min(REWARD_BOUNDS.max, rawReward));
  return clipped > 0.95 ? 0.95 : clipped;
}

/**
 * Process a single tenant's telemetry stream.
 */
async function processTenantStream(streamKey: string): Promise<{
  processed: number;
  deltas: Array<{ stateAction: string; delta: number; volume: number }>;
}> {
  const groupId = "rl_workers";
  const consumerId = `worker_${streamKey.replace(/[:.]/g, "_")}`;
  let processed = 0;
  const deltas: Array<{ stateAction: string; delta: number; volume: number }> = [];

  try {
    // Read messages from stream
    const messages = await redis.xreadgroup(
      "GROUP", groupId, consumerId,
      "COUNT", BATCH_SIZE,
      "STREAMS", streamKey, ">"
    );

    if (!messages || messages.length === 0) return { processed: 0, deltas: [] };

    const processedIds: string[] = [];

    for (const stream of messages) {
      const streamMessages = Array.isArray(stream[1]) ? stream[1] : [];
      for (const message of streamMessages) {
        const messageId = String(message[0]);
        const messageData = message[1] as Record<string, string>;
        const eventStr = messageData.data || messageData[""] || "";

        if (!eventStr) continue;

        let event: TelemetryEvent;
        try {
          event = JSON.parse(eventStr);
        } catch {
          await redis.xack(streamKey, groupId, messageId);
          continue;
        }

        // Idempotency check
        const idempotencyKey = `processed:${event.trace_id}:${event.action.provider_id}`;
        const isDuplicate = await redis.set(idempotencyKey, "1", { nx: true, ex: 86400 });
        if (!isDuplicate) {
          await redis.xack(streamKey, groupId, messageId);
          continue;
        }

        // Compute sanitized reward
        const finalReward = sanitizeReward(event);

        // Update tenant Q-table
        const stateAction = `${event.state.task_type}:${event.action.provider_id}`;
        const qKey = `policy:${event.org_id}:${event.environment}:${POLICY_VERSION}:q_table`;

        const currentQ = parseFloat((await redis.hget(qKey, stateAction)) || "0");
        const newQ = currentQ + LEARNING_RATE * (finalReward - currentQ);

        await redis.hset(qKey, { [stateAction]: newQ.toString() });

        // Track delta for global update
        const delta = newQ - currentQ;
        if (Math.abs(delta) > 0.01) {
          deltas.push({
            stateAction,
            delta,
            volume: 1,
          });
        }

        processedIds.push(messageId);
        processed++;
      }
    }

    // Acknowledge all processed messages
    if (processedIds.length > 0) {
      await redis.xack(streamKey, groupId, ...processedIds);
    }
  } catch (error) {
    console.error(`[RL Worker] Error processing ${streamKey}:`, error);
  }

  return { processed, deltas };
}

/**
 * Update the global Q-table with tenant deltas (federated learning).
 * Uses log-scaled volume dampening (Anti-Whale protection).
 */
async function updateGlobalPrior(
  deltas: Array<{ stateAction: string; delta: number; volume: number }>
): Promise<void> {
  if (deltas.length === 0) return;

  // Aggregate deltas per state-action pair
  const aggregated = new Map<string, { weightedDeltaSum: number; totalWeight: number }>();

  for (const d of deltas) {
    // Anti-Whale: log-scaled weight
    const weight = Math.min(5.0, Math.log10(1 + d.volume));
    const current = aggregated.get(d.stateAction) || { weightedDeltaSum: 0, totalWeight: 0 };
    aggregated.set(d.stateAction, {
      weightedDeltaSum: current.weightedDeltaSum + d.delta * weight,
      totalWeight: current.totalWeight + weight,
    });
  }

  // Update global Q-table
  const globalKey = `policy:global:${POLICY_VERSION}:q_table`;
  for (const [key, shift] of aggregated.entries()) {
    const finalDelta = shift.weightedDeltaSum / shift.totalWeight;
    const oldGlobalQ = parseFloat((await redis.hget(globalKey, key)) || "0");
    const newGlobalQ = oldGlobalQ + META_LEARNING_RATE * finalDelta;
    await redis.hset(globalKey, { [key]: newGlobalQ.toString() });
  }
}

/**
 * Main processing loop.
 */
async function processEpoch(): Promise<void> {
  console.log(`[RL Worker] Starting epoch at ${new Date().toISOString()}`);

  try {
    // Get all active tenant streams
    const activeStreams = await redis.smembers("system:active_org_streams");
    console.log(`[RL Worker] Found ${activeStreams?.length || 0} active streams`);

    if (!activeStreams || activeStreams.length === 0) return;

    let totalProcessed = 0;
    const allDeltas: Array<{ stateAction: string; delta: number; volume: number }> = [];

    for (const streamKey of activeStreams) {
      const { processed, deltas } = await processTenantStream(streamKey as string);
      totalProcessed += processed;
      allDeltas.push(...deltas);
    }

    // Update global prior with aggregated deltas
    await updateGlobalPrior(allDeltas);

    console.log(`[RL Worker] Epoch complete: ${totalProcessed} events processed`);
  } catch (error) {
    console.error("[RL Worker] Epoch failed:", error);
  }
}

// --- HTTP Server for health checks and manual triggering ---

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "rl-worker" }));
    return;
  }

  if (req.method === "POST" && req.url === "/process") {
    await processEpoch();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, () => {
  console.log(`[RL Worker] Running on port ${PORT}`);

  // Auto-process every 30 seconds
  setInterval(processEpoch, 30000);

  // Process immediately on start
  setTimeout(processEpoch, 2000);
});
