// ============================================================
// AGENTIC OS GRID — Trust Engine
// Evaluates tenant credibility for the federated learning system.
// trust = 0.35*stability + 0.25*snr + 0.25*alignment + 0.15*(1-exploration)
// ============================================================

import type { TenantTrust, TrustTier } from "@/lib/types";
import {
  TRUST_INITIAL_SCORE,
  TRUST_TIERS,
  TRUST_WEIGHTS,
  REDIS_KEYS,
} from "@/lib/config";
import { redis } from "@/lib/db/redis";

/**
 * Get the trust profile for a tenant.
 */
export async function getTenantTrust(orgId: string): Promise<TenantTrust> {
  try {
    const cached = await redis.hgetall(REDIS_KEYS.tenantTrust(orgId));
    if (cached && typeof cached === "object" && Object.keys(cached).length > 0) {
      return {
        orgId,
        trustScore: parseFloat(cached.trust_score as string) || TRUST_INITIAL_SCORE,
        stability: parseFloat(cached.stability as string) || 0,
        snr: parseFloat(cached.snr as string) || 0,
        alignment: parseFloat(cached.alignment as string) || 0,
        explorationRatio: parseFloat(cached.exploration_ratio as string) || 0,
        totalUpdates: parseInt(cached.total_updates as string) || 0,
        effectiveWeight: parseFloat(cached.effective_weight as string) || 0,
        lastUpdated: parseInt(cached.last_updated as string) || 0,
        tier: (cached.tier as TrustTier) || "standard",
      };
    }
  } catch (error) {
    console.warn(`[Trust] Failed to load trust for ${orgId}:`, error);
  }

  return createDefaultTrust(orgId);
}

function createDefaultTrust(orgId: string): TenantTrust {
  return {
    orgId,
    trustScore: TRUST_INITIAL_SCORE,
    stability: 0,
    snr: 0,
    alignment: 0,
    explorationRatio: 0.5,
    totalUpdates: 0,
    effectiveWeight: 0,
    lastUpdated: Date.now(),
    tier: "standard",
  };
}

/**
 * Update tenant trust based on behavioral signals.
 */
export async function updateTenantTrust(
  orgId: string,
  metrics: {
    variance: number;
    goodUpdates: number;
    totalUpdates: number;
    cosineSimilarity: number;
    explorationRatio: number;
    volume: number;
  }
): Promise<TenantTrust> {
  const stability = Math.max(0, Math.min(1, 1 - metrics.variance));
  const snr = metrics.totalUpdates > 0
    ? Math.max(0, Math.min(1, metrics.goodUpdates / metrics.totalUpdates))
    : 0;
  const alignment = Math.max(0, Math.min(1, metrics.cosineSimilarity));
  const exploration = Math.max(0, Math.min(1, metrics.explorationRatio));

  const trustScore = Math.max(0, Math.min(1,
    TRUST_WEIGHTS.stability * stability +
    TRUST_WEIGHTS.snr * snr +
    TRUST_WEIGHTS.alignment * alignment +
    TRUST_WEIGHTS.exploration * (1 - exploration)
  ));

  // Effective weight = trust * log(1 + volume)
  const effectiveWeight = trustScore * Math.min(5.0, Math.log10(1 + metrics.volume));

  // Determine tier
  let tier: TrustTier = "risk";
  if (trustScore >= TRUST_TIERS.gold.min) tier = "gold";
  else if (trustScore >= TRUST_TIERS.standard.min) tier = "standard";
  else if (trustScore >= TRUST_TIERS.variable.min) tier = "variable";

  const trust: TenantTrust = {
    orgId,
    trustScore,
    stability,
    snr,
    alignment,
    explorationRatio: exploration,
    totalUpdates: metrics.totalUpdates,
    effectiveWeight,
    lastUpdated: Date.now(),
    tier,
  };

  // Persist to Redis
  await redis.hset(REDIS_KEYS.tenantTrust(orgId), {
    trust_score: trustScore.toString(),
    stability: stability.toString(),
    snr: snr.toString(),
    alignment: alignment.toString(),
    exploration_ratio: exploration.toString(),
    total_updates: metrics.totalUpdates.toString(),
    effective_weight: effectiveWeight.toString(),
    last_updated: Date.now().toString(),
    tier,
  });

  return trust;
}

/**
 * Get all known tenants and their trust scores.
 */
export async function getAllTenantTrusts(): Promise<TenantTrust[]> {
  // This is a simplified version — in production you'd scan keys
  // For now, return known tenants
  const defaultTrust = await getTenantTrust("default");
  return [defaultTrust];
}
