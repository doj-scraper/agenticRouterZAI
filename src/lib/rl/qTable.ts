// ============================================================
// AGENTIC OS GRID — Q-Table Operations
// Manages Q-value storage and retrieval in Redis Hashes.
// Supports both global and tenant-specific Q-tables.
// ============================================================

import { LEARNING_RATE, POLICY_VERSION, REDIS_KEYS } from "@/lib/config";
import { redis } from "@/lib/db/redis";

/**
 * Get a Q-value for a state-action pair.
 * Falls back from tenant-specific → global → default (0).
 */
export async function getQValue(
  stateAction: string,
  orgId: string = "default",
  environment: string = "dev"
): Promise<number> {
  try {
    // Try tenant-specific first
    const tenantKey = REDIS_KEYS.tenantQTable(orgId, environment, POLICY_VERSION);
    const tenantQ = await redis.hget(tenantKey, stateAction);
    if (tenantQ !== null && tenantQ !== undefined) {
      return parseFloat(tenantQ);
    }

    // Fallback to global
    const globalKey = REDIS_KEYS.globalQTable(POLICY_VERSION);
    const globalQ = await redis.hget(globalKey, stateAction);
    if (globalQ !== null && globalQ !== undefined) {
      return parseFloat(globalQ);
    }
  } catch (error) {
    console.warn("[Q-Table] Failed to read:", error);
  }

  return 0; // Cold start default
}

/**
 * Update a Q-value using the Q-learning update rule:
 * Q_new = Q_old + α * (Reward - Q_old)
 */
export async function updateQValue(
  stateAction: string,
  reward: number,
  orgId: string = "default",
  environment: string = "dev"
): Promise<number> {
  try {
    const currentQ = await getQValue(stateAction, orgId, environment);
    const newQ = currentQ + LEARNING_RATE * (reward - currentQ);

    // Update tenant-specific Q-table
    const tenantKey = REDIS_KEYS.tenantQTable(orgId, environment, POLICY_VERSION);
    await redis.hset(tenantKey, { [stateAction]: newQ.toString() });

    return newQ;
  } catch (error) {
    console.error("[Q-Table] Failed to update:", error);
    return 0;
  }
}

/**
 * Get all entries in a Q-table (for visualization).
 */
export async function getQTable(
  orgId?: string,
  environment?: string
): Promise<Record<string, number>> {
  try {
    let key: string;
    if (orgId && environment) {
      key = REDIS_KEYS.tenantQTable(orgId, environment, POLICY_VERSION);
    } else {
      key = REDIS_KEYS.globalQTable(POLICY_VERSION);
    }

    const all = await redis.hgetall(key);
    const result: Record<string, number> = {};
    if (all && typeof all === "object") {
      for (const [k, v] of Object.entries(all)) {
        result[k] = parseFloat(v as string);
      }
    }
    return result;
  } catch (error) {
    console.error("[Q-Table] Failed to read table:", error);
    return {};
  }
}

/**
 * Get the size of a Q-table (number of state-action pairs learned).
 */
export async function getQTableSize(
  orgId?: string,
  environment?: string
): Promise<number> {
  try {
    let key: string;
    if (orgId && environment) {
      key = REDIS_KEYS.tenantQTable(orgId, environment, POLICY_VERSION);
    } else {
      key = REDIS_KEYS.globalQTable(POLICY_VERSION);
    }
    return (await redis.hlen(key)) || 0;
  } catch {
    return 0;
  }
}

/**
 * Update the global Q-table with a delta from tenant learning.
 * Uses a small meta-learning rate to prevent rapid drift.
 */
export async function updateGlobalQTable(
  stateAction: string,
  delta: number,
  metaLearningRate: number = 0.05
): Promise<void> {
  try {
    const globalKey = REDIS_KEYS.globalQTable(POLICY_VERSION);
    const currentQ = parseFloat((await redis.hget(globalKey, stateAction)) || "0");
    const newQ = currentQ + metaLearningRate * delta;

    await redis.hset(globalKey, { [stateAction]: newQ.toString() });
  } catch (error) {
    console.error("[Q-Table] Failed to update global:", error);
  }
}

/**
 * Clear a tenant's Q-table (for testing or reset).
 */
export async function clearQTable(
  orgId: string,
  environment: string = "dev"
): Promise<void> {
  try {
    const key = REDIS_KEYS.tenantQTable(orgId, environment, POLICY_VERSION);
    await redis.del(key);
  } catch (error) {
    console.error("[Q-Table] Failed to clear:", error);
  }
}
