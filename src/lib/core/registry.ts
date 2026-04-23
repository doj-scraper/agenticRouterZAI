// ============================================================
// AGENTIC OS GRID — Provider Registry
// Manages AI provider configurations, priorities, and stats.
// ============================================================

import type { ProviderConfig, ProviderId, ProviderStats } from "@/lib/types";
import { DEFAULT_PROVIDERS } from "@/lib/config";
import { REDIS_KEYS } from "@/lib/config";
import { redis } from "@/lib/db/redis";

// --- In-Memory Provider State ---
let providers: Map<ProviderId, ProviderConfig> = new Map();
let stats: Map<ProviderId, ProviderStats> = new Map();

/**
 * Initialize the registry with default providers and load from Redis.
 */
export async function initRegistry(): Promise<void> {
  // Load defaults
  for (const config of DEFAULT_PROVIDERS) {
    providers.set(config.id, { ...config });
  }

  // Attempt to load persisted configs from Redis
  try {
    for (const [id] of providers) {
      const cached = await redis.get<ProviderConfig>(`registry:config:${id}`);
      if (cached) {
        providers.set(id, cached);
      }
    }

    // Load stats from Redis
    for (const [id] of providers) {
      const cachedStats = await redis.get<ProviderStats>(REDIS_KEYS.providerStats(id));
      if (cachedStats) {
        stats.set(id, cachedStats);
      } else {
        // Initialize with defaults
        stats.set(id, createDefaultStats(id));
      }
    }
  } catch (error) {
    console.warn("[Registry] Failed to load from Redis, using defaults:", error);
    for (const [id] of providers) {
      stats.set(id, createDefaultStats(id));
    }
  }
}

function createDefaultStats(id: ProviderId): ProviderStats {
  return {
    id,
    successRate: 0.5,
    avgLatency: 500,
    avgCost: 0.001,
    qualityScore: 0.5,
    usageCount: 0,
    totalTokensIn: 0,
    totalTokensOut: 0,
    totalCost: 0,
    lastUsed: 0,
    taskStats: {},
    lastUpdated: Date.now(),
  };
}

/**
 * Get all provider configurations.
 */
export function getAllProviders(): ProviderConfig[] {
  return Array.from(providers.values());
}

/**
 * Get a single provider by ID.
 */
export function getProvider(id: ProviderId): ProviderConfig | undefined {
  return providers.get(id);
}

/**
 * Get stats for a provider.
 */
export function getProviderStats(id: ProviderId): ProviderStats | undefined {
  return stats.get(id);
}

/**
 * Get stats for all providers.
 */
export function getAllProviderStats(): ProviderStats[] {
  return Array.from(stats.values());
}

/**
 * Get all enabled providers sorted by priority.
 */
export function getEnabledProviders(): ProviderConfig[] {
  return Array.from(providers.values())
    .filter((p) => p.enabled && p.status !== "circuit_open")
    .sort((a, b) => a.priority - b.priority);
}

/**
 * Update provider configuration and persist to Redis.
 */
export async function updateProvider(
  id: ProviderId,
  updates: Partial<ProviderConfig>
): Promise<ProviderConfig> {
  const existing = providers.get(id);
  if (!existing) {
    throw new Error(`Provider not found: ${id}`);
  }

  const updated = { ...existing, ...updates };
  providers.set(id, updated);
  await redis.set(`registry:config:${id}`, updated);
  return updated;
}

/**
 * Toggle a provider's enabled state.
 */
export async function toggleProvider(id: ProviderId, enabled: boolean): Promise<void> {
  await updateProvider(id, {
    enabled,
    status: enabled ? "active" : "disabled",
  });
}

/**
 * Update provider stats after a request and persist.
 */
export async function updateProviderStats(
  providerId: ProviderId,
  result: {
    success: boolean;
    latency: number;
    cost: number;
    tokensIn: number;
    tokensOut: number;
    qualityScore?: number;
    taskType?: string;
  }
): Promise<void> {
  const current = stats.get(providerId) || createDefaultStats(providerId);
  current.usageCount++;

  // Running average for success rate
  current.successRate =
    (current.successRate * (current.usageCount - 1) + (result.success ? 1 : 0)) /
    current.usageCount;

  // EMA smoothing for latency
  current.avgLatency = current.avgLatency * 0.9 + result.latency * 0.1;

  // EMA smoothing for cost
  current.avgCost = current.avgCost * 0.9 + result.cost * 0.1;

  // Quality signal (learned from feedback or heuristics)
  if (result.qualityScore !== undefined) {
    current.qualityScore =
      current.qualityScore * 0.9 + result.qualityScore * 0.1;
  } else if (result.success) {
    current.qualityScore = Math.min(1, current.qualityScore + 0.01);
  } else {
    current.qualityScore = Math.max(0, current.qualityScore - 0.05);
  }

  // Accumulate totals
  current.totalTokensIn += result.tokensIn;
  current.totalTokensOut += result.tokensOut;
  current.totalCost += result.cost;
  current.lastUsed = Date.now();
  current.lastUpdated = Date.now();

  // Per-task-type stats
  if (result.taskType) {
    if (!current.taskStats[result.taskType]) {
      current.taskStats[result.taskType] = {
        successRate: 0.5,
        avgLatency: 500,
        avgCost: 0.001,
        usageCount: 0,
      };
    }
    const ts = current.taskStats[result.taskType]!;
    ts.usageCount++;
    ts.successRate =
      (ts.successRate * (ts.usageCount - 1) + (result.success ? 1 : 0)) /
      ts.usageCount;
    ts.avgLatency = ts.avgLatency * 0.9 + result.latency * 0.1;
    ts.avgCost = ts.avgCost * 0.9 + result.cost * 0.1;
  }

  stats.set(providerId, current);
  await redis.set(REDIS_KEYS.providerStats(providerId), current);
}
