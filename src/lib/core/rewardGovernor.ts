// ============================================================
// AGENTIC OS GRID — Reward Governor
// The "voltage regulator" that sanitizes reward math before
// it reaches the Q-table. Prevents reward hacking / Goodhart's Law.
//
// Features:
//   1. Reward Clipping — mathematically clamps total reward
//   2. Lexicographic Guardrails — quality floor veto
//   3. Anomaly Smoothing — dampens suspiciously perfect scores
// ============================================================

import { REWARD_BOUNDS, REWARD_QUALITY_FLOOR, REWARD_WEIGHTS, RL_CONFIG } from "@/lib/config";
import type { RewardSignal } from "@/lib/types";

/**
 * Compute the raw reward from execution metrics.
 * reward = quality * W.q - latency * W.lat - cost * W.cost - (failed ? W.fail : 0)
 */
export function computeRawReward(params: {
  quality: number;
  latencyMs: number;
  cost: number;
  failed: boolean;
}): number {
  const { quality, latencyMs, cost, failed } = params;
  const w = REWARD_WEIGHTS;

  return (
    quality * w.quality -
    (latencyMs / 1000) * w.latency -
    cost * w.cost -
    (failed ? w.failure : 0)
  );
}

/**
 * Normalize a value to 0–1 range given a reasonable max.
 */
export function normalize(value: number, max: number): number {
  return Math.min(1, Math.max(0, value / max));
}

/**
 * Sanitize the reward before it touches the Q-table.
 * This is the Governor that enforces system stability.
 *
 * @param rawQuality - raw quality score (0–1)
 * @param latencyMs - raw latency in milliseconds
 * @param cost - raw cost in dollars
 * @param failed - whether the request failed
 * @returns sanitized reward clamped to REWARD_BOUNDS
 */
export function sanitizeReward(
  rawQuality: number,
  latencyMs: number,
  cost: number,
  failed: boolean
): RewardSignal {
  // Normalize inputs
  const latencyNorm = normalize(latencyMs, 5000); // 5s = worst
  const costNorm = normalize(cost, 0.10); // $0.10 = worst

  // 1. LEXICOGRAPHIC GUARDRAIL: The Quality Veto
  // If the output is garbage, kill the reward entirely.
  if (rawQuality < REWARD_QUALITY_FLOOR || failed) {
    return {
      traceId: "",
      quality: rawQuality,
      latencyNorm,
      costNorm,
      failed,
      rawReward: computeRawReward({ quality: rawQuality, latencyMs, cost, failed }),
      sanitizedReward: REWARD_BOUNDS.min,
    };
  }

  // 2. Compute weighted raw reward
  const rawReward = computeRawReward({ quality: rawQuality, latencyMs, cost, failed });

  // 3. REWARD CLIPPING — prevent run-away math
  const clippedReward = Math.max(
    REWARD_BOUNDS.min,
    Math.min(REWARD_BOUNDS.max, rawReward)
  );

  // 4. ANOMALY SMOOTHING — dampen suspiciously perfect scores
  const finalReward = clippedReward > 0.95 ? 0.95 : clippedReward;

  return {
    traceId: "",
    quality: rawQuality,
    latencyNorm,
    costNorm,
    failed,
    rawReward,
    sanitizedReward: finalReward,
  };
}

/**
 * Check if a reward spike is detected (cost anomaly).
 * Used by the safety system to increase cost penalty.
 */
export function isCostSpike(currentCost: number, avgCost: number): boolean {
  if (avgCost === 0) return false;
  return currentCost > avgCost * 5; // 5x average = spike
}
